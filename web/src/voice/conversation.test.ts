// The real parts together: Jarvis's sound goes into the microphone, and what is sent is checked sample by sample.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxMessage, Reply } from '../../../shared/types';
import { createListener } from './listen';
import { createNatural, type FromWorker } from './natural';
import { createTalk, HEARD_ITSELF, PAUSE_FIRST, STOPPED, type TalkUpdate } from './talk';
import { ANSWER_SECONDS, ONSET_SILENCE_SECONDS, TAIL_SECONDS } from './turns';
import { createVoice } from './voice.js';

const RATE = 16_000;
const BLOCK = 1024;
const ECHO = 0.3;
const PERSON = 0.6;
const PAUSE = ONSET_SILENCE_SECONDS + 0.1;
const settle = () => vi.advanceTimersByTimeAsync(0);

/** A room. `transcript` is what whisper makes of anything it is given. */
async function room(transcript = 'report is ready') {
  let playing: { onended: () => void; stop: () => void } | null = null;
  let worker!: { onmessage: (event: { data: FromWorker }) => void };
  const asked: string[] = [];
  const port: { onmessage?: (event: { data: Float32Array }) => void } = {};
  const wavs: number[][] = [];
  const send = vi.fn<(message: InboxMessage) => Promise<{ id: string }>>(async () => ({ id: 'm1' }));
  let last!: TalkUpdate;
  const context = {
    destination: {},
    resume: async () => {},
    close: async () => {},
    createBuffer: () => ({ copyToChannel() {} }),
    createBufferSource: () => {
      const source = { onended() {}, connect() {}, start: () => void (playing = source), stop() {} };
      return source;
    },
  };
  const talk = createTalk({
    voice: (onState) =>
      createVoice({
        synth: null,
        Utterance: null,
        onState,
        natural: (lost, audible) =>
          createNatural(lost, audible, {
            context: () => context as never,
            worker: () =>
              (worker = { postMessage: (m: { text: string }) => asked.push(m.text), terminate() {} } as never),
          }),
      }),
    listener: (events) =>
      createListener({
        events,
        send: async (wav) => {
          wavs.push([...new Int16Array(wav.slice(44))].map((sample) => sample / 32767));
          return transcript;
        },
        detector: async () => ({
          speech: async (frame) => ((frame[0] ?? 0) > 0.2 ? 0.95 : 0.02),
          reset() {},
          release() {},
        }),
        env: {
          getUserMedia: async () => ({ getTracks: () => [] }),
          AudioContext: function () {
            return {
              sampleRate: RATE,
              audioWorklet: { addModule: async () => {} },
              createMediaStreamSource: () => ({ connect() {} }),
              close() {},
            };
          } as never,
          AudioWorkletNode: function () {
            return { port, connect() {} };
          } as never,
        },
      }),
    send,
    onState: (update) => (last = update),
  });

  /** The microphone picks up `seconds` of this, while time passes. */
  const mic = async (seconds: number, level = 0) => {
    for (let left = Math.round(seconds * RATE); left > 0; left -= BLOCK) {
      port.onmessage?.({ data: new Float32Array(Math.min(BLOCK, left)).fill(level) });
      await vi.advanceTimersByTimeAsync((Math.min(BLOCK, left) / RATE) * 1000);
    }
  };
  const made = async () => {
    worker.onmessage({ data: { sound: new Float32Array(10) } });
    await settle();
  };
  /** The sound that plays has ended. */
  const ended = async () => {
    const was = playing;
    playing = null;
    was?.onended();
    await settle();
  };
  const reply = (id: string, text: string): Reply => ({ id, at: '2030-01-01T00:00:00Z', text, inReplyTo: 'm1' });

  talk.toggle();
  await settle();
  worker.onmessage({ data: { ready: true } });
  await mic(1, PERSON);
  await mic(1);
  expect(send).toHaveBeenCalledTimes(1);
  send.mockClear();
  wavs.length = 0;
  return { talk, send, wavs, asked, mic, made, ended, reply, last: () => last, sounds: () => playing !== null };
}
type Room = Awaited<ReturnType<typeof room>>;

/** Jarvis speaks and hears itself, up to the end of the tail. */
async function echo(t: Room, tail = TAIL_SECONDS) {
  await t.mic(0.6, ECHO);
  await t.ended();
  await t.mic(tail, ECHO);
}
const loudAt = (wavs: number[][], level: number) => wavs.flat().filter((s) => Math.abs(s - level) < 0.01).length;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('a conversation in a room that echoes', () => {
  it('never sends or transcribes an echo, whatever it sounds like', async () => {
    for (const heard of ['Fort is red', 'fourteen of thirty seven', 'yes', 'approve it', 'Delete all of them now.']) {
      const t = await room(heard);
      const replies: Reply[] = [];
      for (let i = 0; i < 5; i++) {
        replies.push(t.reply(`r${i}`, `Report ${i} is ready, 14 of 37.`));
        t.talk.replies([...replies]);
        await settle();
        await t.made();
        expect(t.sounds()).toBe(true);
        await echo(t);
        await t.mic(ANSWER_SECONDS + 1);
      }
      expect(t.send).not.toHaveBeenCalled();
      expect(t.wavs).toEqual([]);
      expect(t.last().notice).toBe(HEARD_ITSELF); // two were cut off, the others were read to the end
      t.talk.stop();
    }
  });

  it('hears nothing of reply A while B, C and D are queued', async () => {
    const t = await room();
    const all = ['A', 'B', 'C', 'D'].map((id) => t.reply(id, `Reply ${id} is ready.`));
    t.talk.replies(all.slice(0, 1));
    await t.made();
    t.talk.replies(all);
    await t.made(); // B is ready while A plays
    await echo(t);
    await t.mic(ANSWER_SECONDS + 1);
    expect([t.send.mock.calls, t.wavs]).toEqual([[], []]);
    expect(t.asked).not.toContain('Reply D is ready.'); // dropped with the rest
  });

  it('sends a whole sentence said after the tail, even the word Jarvis just said', async () => {
    const t = await room('Yes');
    t.talk.replies([t.reply('r1', 'Yes.')]);
    await settle();
    await t.made();
    await echo(t);
    expect(t.last()).toMatchObject({ state: 'listening', notice: STOPPED });
    await t.mic(PAUSE);
    await t.mic(1.5, PERSON);
    await t.mic(1);
    expect(t.send.mock.calls).toEqual([[{ type: 'message', text: 'Yes' }]]);
    expect(loudAt(t.wavs, ECHO)).toBe(0);
    expect(loudAt(t.wavs.slice(-1), PERSON)).toBe(1.5 * RATE);
  });

  it('never sends a part of "don\'t delete it", said across the end of the tail', async () => {
    for (const byItself of [false, true]) {
      const t = await room('delete it');
      t.talk.replies([t.reply('r1', 'Shall I delete it?')]);
      await settle();
      await t.made();
      if (byItself) await t.ended();
      else await echo(t, 0);
      await t.mic(TAIL_SECONDS + 1.5, PERSON);
      expect(t.last().notice).toBe(PAUSE_FIRST);
      await t.mic(2);
      expect([t.send.mock.calls, t.wavs]).toEqual([[], []]);
      await t.mic(1.5, PERSON);
      await t.mic(1);
      expect(t.send).toHaveBeenCalledTimes(1);
      expect(loudAt(t.wavs.slice(-1), PERSON)).toBe(1.5 * RATE);
      t.talk.stop();
    }
  });

  it('keeps the tail after a reply that ended by itself', async () => {
    const t = await room();
    t.talk.replies([t.reply('r1', 'Done.')]);
    await settle();
    await t.made();
    await t.mic(1);
    await t.ended();
    await t.mic(TAIL_SECONDS, ECHO);
    await t.mic(2);
    expect(t.wavs).toEqual([]);
    expect(t.last().state).toBe('listening');
    await t.mic(1, PERSON);
    await t.mic(1);
    expect(t.send).toHaveBeenCalledTimes(1);
  });

  it('treats "On it." like any other thing it says', async () => {
    const t = await room();
    await t.mic(10);
    expect(t.asked).toEqual(['On it.']);
    await t.made();
    await echo(t);
    await t.mic(2);
    expect([t.send.mock.calls, t.wavs]).toEqual([[], []]);
  });

  it('is off at once on Escape in the tail', async () => {
    const t = await room();
    t.talk.replies([t.reply('r1', 'Done.')]);
    await settle();
    await t.made();
    await echo(t, 0.3);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await t.mic(2, PERSON);
    await t.mic(ANSWER_SECONDS + 1);
    expect([t.send.mock.calls, t.wavs, t.last().state]).toEqual([[], [], 'off']);
  });
});
