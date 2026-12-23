import { describe, expect, it, vi } from 'vitest';
import { createListener, PAUSE_SECONDS } from './listen';
import { MIC_BLOCKED, MIC_UNSUPPORTED } from './mic';

const RATE = 16_000;
const tick = () => new Promise((r) => setTimeout(r));

const words = async (...[, kind]: [ArrayBuffer, string?]): Promise<string> =>
  kind === 'draft' ? 'so far' : 'the words';

function setup(send = vi.fn(words)) {
  const port: { onmessage: ((e: { data: Float32Array }) => void) | null } = { onmessage: null };
  const track = { stop: vi.fn() };
  const context = {
    sampleRate: RATE,
    destination: {},
    audioWorklet: { addModule: vi.fn(async () => {}) },
    createMediaStreamSource: () => ({ connect: vi.fn() }),
    close: vi.fn(),
  };
  const events = { hearing: vi.fn(), words: vi.fn(), utterance: vi.fn(), unusable: vi.fn() };
  const listener = createListener({
    send,
    events,
    env: {
      getUserMedia: async () => ({ getTracks: () => [track] }),
      AudioContext: function () {
        return context;
      } as never,
      AudioWorkletNode: function () {
        return { port, connect: vi.fn() };
      } as never,
    },
  });
  /** Feeds `seconds` of a tone (or of silence) in blocks of 0.1 s. */
  const feed = async (seconds: number, level = 0) => {
    for (let i = 0; i < Math.round(seconds * 10); i++) {
      port.onmessage?.({ data: new Float32Array(RATE / 10).fill(level) });
      await tick();
    }
  };
  const phrases = () => send.mock.calls.filter(([, kind]) => kind !== 'draft');
  return { listener, events, send, feed, track, context, phrases };
}

describe('createListener', () => {
  it('hands on each thing said once a pause follows it', async () => {
    const t = setup();
    await t.listener.start();
    await t.feed(3);
    expect(t.events.hearing).not.toHaveBeenCalled();
    await t.feed(2, 0.3);
    expect(t.events.words).toHaveBeenCalledWith('so far');
    await t.feed(PAUSE_SECONDS + 0.2);
    expect(t.events.hearing.mock.calls).toEqual([[true], [false]]);
    expect(t.events.utterance).toHaveBeenCalledTimes(1);
    await expect(t.events.utterance.mock.calls[0]?.[0]).resolves.toBe('the words');
    expect(t.phrases()).toHaveLength(1);
    // The silence before it was not kept: half a second, the two spoken ones and the pause.
    expect((t.phrases()[0]?.[0] as ArrayBuffer).byteLength).toBeLessThan(44 + 3.3 * RATE * 2);
  });

  it('asks again when the person carries on after a short pause', async () => {
    const t = setup();
    await t.listener.start();
    await t.feed(1, 0.3);
    await t.feed(0.7);
    await t.feed(1, 0.3);
    await t.feed(PAUSE_SECONDS + 0.2);
    expect(t.events.utterance).toHaveBeenCalledTimes(1);
    expect(t.phrases()).toHaveLength(2);
  });

  it('ignores a knock, and everything heard while muted', async () => {
    const t = setup();
    await t.listener.start();
    await t.feed(0.1, 0.5);
    await t.feed(2);
    t.listener.mute(true);
    await t.feed(2, 0.3);
    t.listener.mute(false);
    await t.feed(0.3, 0.3);
    await t.feed(2);
    expect(t.events.utterance).not.toHaveBeenCalled();
  });

  it('releases the mic at once when stopped', async () => {
    const t = setup();
    await t.listener.start();
    await t.feed(1, 0.3);
    t.listener.stop();
    expect(t.track.stop).toHaveBeenCalled();
    expect(t.context.close).toHaveBeenCalled();
    await t.feed(2);
    expect(t.events.utterance).not.toHaveBeenCalled();
  });

  it('uses the slower transcriber when the quick one fails', async () => {
    const send = vi.fn(async (...[, kind]: [ArrayBuffer, string?]): Promise<string> => {
      if (kind) throw Object.assign(new Error('missing'), { status: 503 });
      return 'slow words';
    });
    const t = setup(send);
    await t.listener.start();
    await t.feed(1, 0.3);
    await t.feed(PAUSE_SECONDS + 0.2);
    await expect(t.events.utterance.mock.calls[0]?.[0]).resolves.toBe('slow words');
  });

  it('says why the mic cannot be used', async () => {
    const events = { hearing: vi.fn(), words: vi.fn(), utterance: vi.fn(), unusable: vi.fn() };
    await expect(createListener({ send: vi.fn(), events, env: {} }).start()).rejects.toThrow(MIC_UNSUPPORTED);
    const refused = createListener({
      send: vi.fn(),
      events,
      env: {
        getUserMedia: () => Promise.reject(Object.assign(new Error(), { name: 'NotAllowedError' })),
        AudioContext: function () {
          return { close: vi.fn() };
        } as never,
        AudioWorkletNode: vi.fn() as never,
      },
    });
    await expect(refused.start()).rejects.toThrow(MIC_BLOCKED);
  });

  it('says at once when this computer cannot turn speech into text', async () => {
    const missing = Object.assign(new Error('Voice is not set up'), { status: 503 });
    const t = setup(vi.fn(async () => Promise.reject(missing)));
    await t.listener.start();
    await tick();
    expect(t.send.mock.calls.map(([, kind]) => kind)).toEqual(['draft', undefined]);
    expect(t.events.unusable).toHaveBeenCalledExactlyOnceWith('Voice is not set up');
  });

  it('says so when the page is older than the server', async () => {
    const stale = Object.assign(new Error('bad token; reload the page'), { status: 403 });
    const t = setup(vi.fn(async () => Promise.reject(stale)));
    await t.listener.start();
    await tick();
    expect(t.events.unusable).toHaveBeenCalledExactlyOnceWith('bad token; reload the page');
  });

  it('carries on without live words when only those are missing', async () => {
    const missing = Object.assign(new Error('whisper-server is missing'), { status: 503 });
    const t = setup(vi.fn(async (_wav, kind?: string) => (kind ? Promise.reject(missing) : 'the words')));
    await t.listener.start();
    await t.feed(1, 0.3);
    await t.feed(PAUSE_SECONDS + 0.2);
    expect(t.events.unusable).not.toHaveBeenCalled();
    await expect(t.events.utterance.mock.calls[0]?.[0]).resolves.toBe('the words');
    expect(t.send.mock.calls.map(([, kind]) => kind)).toEqual(['draft', undefined, undefined]);
  });

  it('does not give up over a hiccup, or after it was stopped', async () => {
    const busy = setup(vi.fn(async () => Promise.reject(Object.assign(new Error('busy'), { status: 429 }))));
    await busy.listener.start();
    await tick();
    expect(busy.send).toHaveBeenCalledTimes(1);
    const missing = Object.assign(new Error('Voice is not set up'), { status: 503 });
    const stopped = setup(vi.fn(async () => Promise.reject(missing)));
    await stopped.listener.start();
    stopped.listener.stop();
    await tick();
    expect([busy.events.unusable.mock.calls, stopped.events.unusable.mock.calls]).toEqual([[], []]);
  });
});
