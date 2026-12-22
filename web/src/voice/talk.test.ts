import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxMessage, Reply } from '../../../shared/types';
import type { ListenEvents } from './listen';
import {
  createTalk,
  HEARD_ITSELF,
  IDLE_STOP,
  INTERRUPTED,
  NO_VOICE,
  PAUSE_FIRST,
  SAY_IT_NOW,
  STOPPED,
  TYPE_INSTEAD,
  worthSending,
  type TalkUpdate,
} from './talk';
import { ANSWER_SECONDS, TAIL_SECONDS } from './turns';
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
    count: () => updates.length,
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
    expect(t.ears.mute).toHaveBeenLastCalledWith(true, false);
    expect(t.last().state).toBe('speaking');
    t.speak({ state: 'idle' });
    expect(t.ears.mute).toHaveBeenLastCalledWith(false, true);
    expect(t.last()).toMatchObject({ state: 'listening', reply: 'answer r1' });
  });

  describe('when Jarvis is interrupted', () => {
    const PLAYING: VoiceUpdate = { state: 'speaking', interruptible: true, audible: true };
    const WAIT = (TAIL_SECONDS + ANSWER_SECONDS) * 1000;
    /** A conversation in which something was said, and Jarvis's voice behaves like the natural one. */
    const begin = async () => {
      const t = setup();
      t.talk.toggle();
      await t.say('First thing.');
      t.voice.hush.mockImplementation(() => t.speak({ state: 'idle', audible: true }));
      return t;
    };
    /** Jarvis is stopped in the middle of a sound, which then ends. */
    const cut = (t: Awaited<ReturnType<typeof begin>>) => {
      t.speak(PLAYING);
      t.events().interrupted();
      t.speak({ state: 'idle' });
    };

    it('stops, says so, and sends what is said after that, whatever Jarvis just said', async () => {
      const t = await begin();
      t.talk.replies([{ ...reply('r1', 'm1'), text: 'Yes' }]);
      t.speak(PLAYING);
      expect(t.ears.mute).toHaveBeenLastCalledWith(true, true);
      expect(t.last()).toMatchObject({ state: 'speaking', stoppable: true });
      t.events().interrupted();
      t.events().interrupted();
      expect(t.voice.hush).toHaveBeenCalledTimes(1);
      expect(t.last()).toMatchObject({ state: 'listening', notice: STOPPED });
      expect(t.ears.mute).toHaveBeenLastCalledWith(true, true); // until the sound has ended
      t.speak({ state: 'idle' });
      expect(t.ears.mute).toHaveBeenLastCalledWith(false, true);
      await t.say('Yes');
      expect(t.send).toHaveBeenLastCalledWith({ type: 'message', text: 'Yes' });
      expect(t.last()).toMatchObject({ state: 'thinking', notice: '' });
      expect(t.said).toEqual(['Yes']); // it does not start again
    });

    it('goes by the sound, whatever is still queued or being made', async () => {
      const t = await begin();
      t.speak(PLAYING);
      t.talk.replies(['a', 'b', 'c', 'd'].map((id) => reply(id, 'm1')));
      expect(t.ears.mute.mock.calls.at(-1)).toEqual([true, true]);
      t.speak({ state: 'speaking', interruptible: true }); // between two sounds
      expect(t.ears.mute.mock.calls.at(-1)).toEqual([false, true]);
    });

    it('keeps what is said between two sounds of a reply, and does not go on over it', async () => {
      const t = await begin();
      t.speak({ state: 'speaking', interruptible: true });
      t.events().hearing(true);
      expect(t.voice.hush).toHaveBeenCalledTimes(1);
      expect(t.last()).toMatchObject({ state: 'hearing', notice: INTERRUPTED });
      t.speak({ state: 'idle' });
      t.events().utterance(Promise.resolve('Wait.'));
      t.events().hearing(false);
      await tick();
      expect(t.send).toHaveBeenCalledTimes(2);
    });

    it('holds new replies and "On it" until it knows who that was', async () => {
      const t = await begin();
      await vi.advanceTimersByTimeAsync(8_000);
      cut(t);
      await vi.advanceTimersByTimeAsync(3_000); // "On it" was due
      t.talk.replies([reply('r2', 'm1')]);
      expect(t.said).toEqual([]);
      await vi.advanceTimersByTimeAsync(WAIT - 3_001);
      expect(t.said).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(t.said).toEqual(['answer r2']);
    });

    it('stops listening over its own voice after two false stops, not after one', async () => {
      const t = await begin();
      cut(t);
      await vi.advanceTimersByTimeAsync(WAIT);
      t.speak(PLAYING);
      expect(t.ears.mute).toHaveBeenLastCalledWith(true, true);
      expect(t.last().notice).toBe(STOPPED);
      t.speak({ state: 'idle' });
      await t.say('Something real.'); // which does not reset the count
      cut(t);
      await t.say('And this answers the stop.');
      await vi.advanceTimersByTimeAsync(WAIT);
      t.speak(PLAYING);
      expect(t.ears.mute).toHaveBeenLastCalledWith(true, true);
      cut(t);
      await t.say('Thank you.'); // whisper's idea of noise
      await vi.advanceTimersByTimeAsync(WAIT);
      expect(t.last().notice).toBe(HEARD_ITSELF);
      expect(HEARD_ITSELF).toMatch(/headphones/);
      t.speak({ state: 'speaking', interruptible: true });
      expect(t.ears.mute).toHaveBeenLastCalledWith(true, false);
      expect(t.last().stoppable).toBe(false);

      t.talk.stop();
      t.talk.toggle(); // a new conversation starts afresh
      t.speak(PLAYING);
      expect(t.ears.mute).toHaveBeenLastCalledWith(true, true);
    });

    it('waits for the end of a long sentence, and for its text, before it counts', async () => {
      const t = await begin();
      for (const text of ['A long one.', 'Another long one.', 'A third.']) {
        cut(t);
        await vi.advanceTimersByTimeAsync(WAIT - 100);
        t.events().hearing(true);
        await vi.advanceTimersByTimeAsync(6_000);
        let finish!: (text: string) => void;
        t.events().utterance(new Promise((r) => (finish = r)));
        t.events().hearing(false);
        await vi.advanceTimersByTimeAsync(3_000);
        finish(text);
        await tick();
      }
      expect(t.send).toHaveBeenCalledTimes(4);
      t.speak(PLAYING);
      expect(t.ears.mute).toHaveBeenLastCalledWith(true, true);
    });

    it('asks someone who talks on to pause, and gives them the full time to say it after that', async () => {
      const t = await begin();
      for (let i = 0; i < 3; i++) {
        cut(t);
        t.events().waiting(true);
        expect(t.last().notice).toBe(PAUSE_FIRST);
        await vi.advanceTimersByTimeAsync(WAIT * 2);
        t.events().waiting(false);
        expect(t.last().notice).toBe(SAY_IT_NOW);
        await vi.advanceTimersByTimeAsync(ANSWER_SECONDS * 1000 - 100);
        await t.say("Don't delete it.");
      }
      expect(t.send).toHaveBeenCalledTimes(4);
      t.speak(PLAYING);
      expect(t.ears.mute).toHaveBeenLastCalledWith(true, true); // none was a false stop
    });

    it('still counts a stop as false when nothing follows the pause', async () => {
      const t = await begin();
      for (let i = 0; i < 2; i++) {
        cut(t);
        t.events().waiting(true);
        t.events().waiting(false);
        await vi.advanceTimersByTimeAsync(ANSWER_SECONDS * 1000);
      }
      expect(t.last().notice).toBe(HEARD_ITSELF);
    });

    it('lets someone who talks on after a reply that ended by itself say it, without counting it', async () => {
      const t = await begin();
      for (let i = 0; i < 3; i++) {
        t.events().waiting(true);
        t.talk.replies([reply(`r${i}`, 'm1')]);
        await vi.advanceTimersByTimeAsync(WAIT);
        t.events().waiting(false);
        await vi.advanceTimersByTimeAsync(ANSWER_SECONDS * 1000 - 1);
        expect(t.said).toHaveLength(i); // the reply waits for them
        await vi.advanceTimersByTimeAsync(1);
        expect(t.said).toHaveLength(i + 1);
      }
      t.speak(PLAYING);
      expect(t.ears.mute).toHaveBeenLastCalledWith(true, true);
    });

    it('does not go on over someone who talks in a gap of a reply', async () => {
      const t = await begin();
      t.speak({ state: 'speaking', interruptible: true });
      t.events().waiting(true);
      expect(t.voice.hush).toHaveBeenCalledTimes(1);
      expect(t.last().notice).toBe(PAUSE_FIRST);
    });

    it('does not take what was said before the stop for an answer to it', async () => {
      const t = await begin();
      for (let i = 0; i < 2; i++) {
        let finish!: (text: string) => void;
        t.events().utterance(new Promise((r) => (finish = r)));
        cut(t);
        finish('Said earlier.');
        await vi.advanceTimersByTimeAsync(WAIT);
      }
      expect(t.last().notice).toBe(HEARD_ITSELF);
    });

    it('ends at once on Escape in the tail, and nothing follows', async () => {
      const t = await begin();
      cut(t);
      await vi.advanceTimersByTimeAsync(300);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(t.last()).toMatchObject({ state: 'off', notice: '' });
      expect([t.ears.stop.mock.calls.length, t.voice.stop.mock.calls.length]).toEqual([1, 1]);
      const updates = t.count();
      t.events().interrupted();
      t.speak({ state: 'idle' });
      await vi.advanceTimersByTimeAsync(WAIT * 2);
      expect(t.count()).toBe(updates);
      expect(t.send).toHaveBeenCalledTimes(1);
    });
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
