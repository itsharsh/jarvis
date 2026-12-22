import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxMessage, Reply } from '../../../shared/types';
import type { ListenEvents } from './listen';
import { createTalk, IDLE_STOP, INTERRUPTED, NO_VOICE, TYPE_INSTEAD, worthSending, type TalkUpdate } from './talk';
import type { VoiceUpdate } from './voice.js';

const reply = (id: string, inReplyTo?: string): Reply => ({
  id,
  at: '2030-01-01T00:00:00Z',
  text: `answer ${id}`,
  inReplyTo,
});
const tick = () => vi.advanceTimersByTimeAsync(0);

function setup(about?: () => Pick<InboxMessage, 'itemId'>) {
  let events!: ListenEvents;
  let speak!: (update: VoiceUpdate) => void;
  const said: string[] = [];
  const voice = {
    on: true,
    start: vi.fn(),
    stop: vi.fn(),
    hush: vi.fn(),
    choose: vi.fn(),
    say: vi.fn((text: string) => said.push(text)),
  };
  const ears = { start: vi.fn(() => Promise.resolve()), stop: vi.fn(), mute: vi.fn() };
  let next = 0;
  const send = vi.fn<(message: InboxMessage) => Promise<{ id: string }>>(async () => ({ id: `m${++next}` }));
  const updates: TalkUpdate[] = [];
  const talk = createTalk({
    voice: (onState) => ((speak = onState), voice),
    listener: (e) => ((events = e), ears),
    send,
    about,
    onState: (u) => updates.push(u),
    keys: document,
  });
  const say = async (text: string) => {
    events.hearing(true);
    events.utterance(Promise.resolve(text));
    events.hearing(false);
    await tick();
  };
  return {
    talk,
    voice,
    ears,
    send,
    said,
    say,
    events: () => events,
    speak: (u: VoiceUpdate) => speak(u),
    last: () => updates.at(-1) as TalkUpdate,
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('worthSending', () => {
  it('drops silence and what whisper invents, and keeps short answers', () => {
    expect(
      ['', ' . ', 'Thank you.', 'you', 'Thanks for watching!', 'Subtitles by someone'].filter(worthSending),
    ).toEqual([]);
    expect(['Yes.', 'Okay', 'Thank you, start it'].every(worthSending)).toBe(true);
  });
});

describe('createTalk', () => {
  it('starts listening without reading anything aloud', () => {
    const t = setup();
    t.talk.replies([reply('old', 'm1')]);
    t.talk.toggle();
    expect(t.voice.start).toHaveBeenCalledWith();
    expect(t.ears.start).toHaveBeenCalled();
    expect(t.said).toEqual([]);
    expect(t.last()).toMatchObject({ state: 'listening', other: '' });
  });

  it('sends only a plain message, speaks only its answer, and listens again', async () => {
    const t = setup(() => ({ itemId: 'A1' }));
    t.talk.toggle();
    await t.say('Approve it and mark it done.');
    expect(t.send.mock.calls).toEqual([[{ type: 'message', text: 'Approve it and mark it done.', itemId: 'A1' }]]);
    expect(t.last()).toMatchObject({ state: 'thinking', words: 'Approve it and mark it done.' });
    t.talk.replies([reply('other'), reply('elsewhere', 'x9')]);
    expect(t.said).toEqual([]);
    expect(t.last().other).toBe('answer elsewhere');
    t.talk.replies([reply('r1', 'm1')]);
    t.talk.replies([reply('r1', 'm1')]);
    expect(t.said).toEqual(['answer r1']);
    t.speak({ state: 'speaking' });
    expect(t.ears.mute).toHaveBeenLastCalledWith(true, undefined);
    expect(t.last().state).toBe('speaking');
    t.speak({ state: 'idle' });
    expect(t.ears.mute).toHaveBeenLastCalledWith(false, undefined);
    expect(t.last()).toMatchObject({ state: 'listening', reply: 'answer r1' });
  });

  it('stops and listens when the person talks over a voice that allows it', async () => {
    const t = setup();
    t.talk.toggle();
    await t.say('First thing.');
    t.talk.replies([reply('r1', 'm1')]);
    t.speak({ state: 'speaking', interruptible: true });
    expect(t.ears.mute).toHaveBeenLastCalledWith(true, true);
    expect(t.voice.hush).not.toHaveBeenCalled();
    t.voice.hush.mockImplementation(() => t.speak({ state: 'idle' }));
    t.events().hearing(true);
    expect(t.voice.hush).toHaveBeenCalledTimes(1);
    expect(t.last()).toMatchObject({ state: 'hearing', notice: INTERRUPTED });
    t.events().utterance(Promise.resolve('Wait, do the other one.'));
    t.events().hearing(false);
    await tick();
    expect(t.send).toHaveBeenLastCalledWith({ type: 'message', text: 'Wait, do the other one.' });
    expect(t.said).toEqual(['answer r1']); // it does not start again
    expect(t.last()).toMatchObject({ state: 'thinking', notice: '' });
  });

  it('passes on what the voice has to say about itself, and a change of voice', () => {
    const t = setup();
    t.talk.chooseVoice(); // off: nothing to change
    t.talk.toggle();
    t.speak({ state: 'idle', notice: 'Another voice.' });
    expect(t.last().notice).toBe('Another voice.');
    t.talk.chooseVoice();
    expect(t.voice.choose).toHaveBeenCalledTimes(1);
  });

  it('keeps a reply until the person has finished speaking', async () => {
    const t = setup();
    t.talk.toggle();
    await t.say('First thing.');
    t.events().hearing(true);
    t.talk.replies([reply('r1', 'm1')]);
    expect(t.said).toEqual([]);
    t.events().utterance(Promise.resolve('Second thing.'));
    t.events().hearing(false);
    await tick();
    expect(t.said).toEqual(['answer r1']);
    expect(t.send).toHaveBeenCalledTimes(2);
  });

  it('does not send noise', async () => {
    const t = setup();
    t.talk.toggle();
    await t.say('Thank you.');
    expect(t.send).not.toHaveBeenCalled();
    expect(t.last().state).toBe('listening');
  });

  it('says why a message was not sent', async () => {
    const t = setup();
    t.send.mockRejectedValueOnce(new Error('too many messages'));
    t.talk.toggle();
    await t.say('Hello there.');
    expect(t.last()).toMatchObject({ state: 'listening', notice: 'Not sent: too many messages' });
  });

  it('says "On it" once when the reply takes long', async () => {
    const t = setup();
    t.talk.toggle();
    await t.say('Do the thing.');
    await vi.advanceTimersByTimeAsync(10_000);
    await t.say('And the other.');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(t.said).toEqual(['On it.']);
  });

  it('stops mic and speech on a second click or Escape, and ignores what was in flight', async () => {
    const t = setup();
    t.talk.toggle();
    let finish!: (text: string) => void;
    t.events().utterance(new Promise((r) => (finish = r)));
    t.talk.toggle();
    expect(t.ears.stop).toHaveBeenCalled();
    expect(t.voice.stop).toHaveBeenCalled();
    finish('Too late.');
    await tick();
    expect(t.send).not.toHaveBeenCalled();
    expect(t.last().state).toBe('off');
    t.talk.toggle();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(t.last().state).toBe('off');
  });

  it('stops by itself after two silent minutes, later when a reply is awaited', async () => {
    const t = setup();
    t.talk.toggle();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(t.last()).toMatchObject({ state: 'off', notice: IDLE_STOP });
    t.talk.toggle();
    await t.say('Long job.');
    await vi.advanceTimersByTimeAsync(360_000);
    expect(t.last().state).toBe('thinking');
    await vi.advanceTimersByTimeAsync(240_000);
    expect(t.last().state).toBe('off');
  });

  it('shows why the mic failed, and says when it cannot speak', async () => {
    const t = setup();
    t.talk.toggle();
    t.speak({ state: 'unavailable' });
    expect(t.last().notice).toBe(NO_VOICE);
    t.talk.stop();
    t.ears.start.mockRejectedValueOnce(new Error('Microphone permission was refused'));
    t.talk.toggle();
    await tick();
    expect(t.last()).toMatchObject({ state: 'off', notice: `Microphone permission was refused ${TYPE_INSTEAD}` });
  });

  it('stops and says what to do when speech cannot be turned into text', async () => {
    const t = setup();
    t.talk.toggle();
    t.events().unusable('Voice is not set up on this computer: the speech model is missing.');
    expect(t.last()).toEqual({
      state: 'off',
      words: '',
      reply: '',
      other: '',
      notice: `Voice is not set up on this computer: the speech model is missing. ${TYPE_INSTEAD}`,
    });
    expect([t.ears.stop.mock.calls.length, t.voice.stop.mock.calls.length]).toEqual([1, 1]);
    expect(TYPE_INSTEAD).toBe('Open Conversation to type instead.');
  });

  it('shows what the listener has to tell, and goes on', () => {
    const t = setup();
    t.talk.toggle();
    t.events().notice('Going by loudness');
    expect(t.last()).toMatchObject({ state: 'listening', notice: 'Going by loudness' });
    t.talk.stop();
    t.events().notice('Too late');
    expect(t.last().notice).toBe('');
  });
});
