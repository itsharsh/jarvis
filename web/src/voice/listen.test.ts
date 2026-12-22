import { describe, expect, it, vi } from 'vitest';
import { createListener, DETECTED_PAUSE_SECONDS, NO_DETECTOR, PAUSE_SECONDS, type Detector } from './listen';
import { MIC_BLOCKED, MIC_UNSUPPORTED } from './mic';
import { ONSET_SILENCE_SECONDS, TAIL_SECONDS } from './turns';

const RATE = 16_000;
const tick = () => new Promise((r) => setTimeout(r));

const words = async (...[, kind]: [ArrayBuffer, string?]): Promise<string> =>
  kind === 'draft' ? 'so far' : 'the words';

/** Takes a tone of 0.2 or more for speech, and anything softer for noise. */
const fakeDetector = () => ({
  speech: vi.fn(async (frame: Float32Array): Promise<number> => ((frame[0] ?? 0) >= 0.2 ? 0.95 : 0.02)),
  reset: vi.fn(),
  release: vi.fn(),
});

function setup(send = vi.fn(words), detector?: () => Promise<Detector>) {
  const port: { onmessage: ((e: { data: Float32Array }) => void) | null } = { onmessage: null };
  const track = { stop: vi.fn() };
  const context = {
    sampleRate: RATE,
    destination: {},
    audioWorklet: { addModule: vi.fn(async () => {}) },
    createMediaStreamSource: () => ({ connect: vi.fn() }),
    close: vi.fn(),
  };
  const events = {
    hearing: vi.fn(),
    interrupted: vi.fn(),
    waiting: vi.fn(),
    words: vi.fn(),
    utterance: vi.fn(),
    unusable: vi.fn(),
    notice: vi.fn(),
  };
  const listener = createListener({
    send,
    events,
    detector,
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
  /** Feeds that many samples of each level, unbroken, in blocks of `size`. */
  const play = async (level: number | number[], samples: number | number[], size: number) => {
    const counts = [samples].flat();
    const all = [level].flat().flatMap((each, i) => new Array<number>(Math.round(counts[i] ?? 0)).fill(each));
    for (let at = 0; at < all.length; at += size) {
      port.onmessage?.({ data: Float32Array.from(all.slice(at, at + size)) });
      await tick();
    }
  };
  const phrases = () => send.mock.calls.filter(([, kind]) => kind !== 'draft');
  return { listener, events, send, feed, play, track, context, phrases };
}

/** How many seconds of a recording are a tone, and how long it is. */
const spoken = (wav: ArrayBuffer) => {
  const samples = new Int16Array(wav.slice(44));
  return { loud: samples.filter((s) => Math.abs(s) > 6000).length / RATE, all: samples.length / RATE };
};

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

  it('keeps a short first word that a short gap follows, and not what came long before', async () => {
    for (const detector of [undefined, async () => fakeDetector()]) {
      for (const gap of [0.3, 0.4, 0.6]) {
        const t = setup(undefined, detector);
        await t.listener.start();
        await tick();
        await t.feed(0.1, 0.3); // a knock
        await t.feed(3);
        await t.feed(0.1, 0.3);
        await t.feed(gap);
        await t.feed(1, 0.3);
        await t.feed(PAUSE_SECONDS + 0.2);
        const { loud, all } = spoken(t.phrases()[0]?.[0] as ArrayBuffer);
        expect(loud, `after ${gap} s`).toBeCloseTo(1.1, 1);
        expect(all).toBeLessThan(3.5);
      }
    }
  });

  it('does not keep everything while knock follows knock', async () => {
    const t = setup();
    await t.listener.start();
    for (let i = 0; i < 20; i++) {
      await t.feed(0.1, 0.3);
      await t.feed(0.5);
    }
    await t.feed(1, 0.3);
    await t.feed(PAUSE_SECONDS + 0.2);
    expect(spoken(t.phrases()[0]?.[0] as ArrayBuffer).all).toBeLessThan(6);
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
    const events = {
      hearing: vi.fn(),
      interrupted: vi.fn(),
      waiting: vi.fn(),
      words: vi.fn(),
      utterance: vi.fn(),
      unusable: vi.fn(),
      notice: vi.fn(),
    };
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

  describe('with the voice detector', () => {
    const start = async <D extends Detector>(detector: D) => {
      const t = setup(undefined, async () => detector);
      await t.listener.start();
      await tick();
      return { ...t, detector };
    };

    it('tells speech from noise, and hands it on after a shorter pause', async () => {
      const t = await start(fakeDetector());
      await t.feed(2, 0.1); // loud, but not a voice
      expect(t.events.hearing).not.toHaveBeenCalled();
      await t.feed(1, 0.3);
      expect(t.events.hearing).toHaveBeenLastCalledWith(true);
      await t.feed(DETECTED_PAUSE_SECONDS - 0.2, 0.1);
      expect(t.events.utterance).not.toHaveBeenCalled();
      await t.feed(0.4, 0.1);
      expect(t.events.utterance).toHaveBeenCalledTimes(1);
      expect(t.phrases()).toHaveLength(1);
      expect(t.events.notice).not.toHaveBeenCalled();
      expect(t.detector.speech.mock.calls.every(([frame]) => frame.length === 512)).toBe(true);
    });

    it('does not cut someone off who stops for a moment', async () => {
      const t = await start(fakeDetector());
      await t.feed(1, 0.3);
      await t.feed(0.6);
      await t.feed(1, 0.3);
      expect(t.events.utterance).not.toHaveBeenCalled();
      await t.feed(1);
      expect(t.events.utterance).toHaveBeenCalledTimes(1);
    });

    it('starts no guess in a silence, where the final text would have to wait for it', async () => {
      for (const spoken of [1.5, 1.6, 1.7, 1.8, 1.9]) {
        const t = await start(fakeDetector());
        await t.feed(spoken, 0.3);
        await t.feed(0.1); // the frame in which it ends
        const guesses = t.send.mock.calls.length;
        await t.feed(1);
        expect(t.send.mock.calls.slice(guesses).map(([, kind]) => kind)).toEqual(['phrase']);
      }
    });

    it('keeps the first word when the detector is behind', async () => {
      const quick = fakeDetector();
      let caughtUp!: () => void;
      const busy = new Promise<void>((r) => (caughtUp = r));
      const t = await start({
        ...quick,
        speech: vi.fn(async (frame: Float32Array) => {
          await busy;
          return quick.speech(frame);
        }),
      });
      await t.feed(1.5, 0.3);
      caughtUp();
      await tick();
      await t.feed(1);
      expect(t.events.utterance).toHaveBeenCalledTimes(1);
      expect((t.phrases()[0]?.[0] as ArrayBuffer).byteLength).toBeGreaterThan(44 + 1.5 * RATE * 2);
    });

    it('keeps what the detector has not judged yet for the next thing said', async () => {
      const quick = fakeDetector();
      let behind = Promise.resolve();
      let caughtUp!: () => void;
      const t = await start({
        ...quick,
        speech: vi.fn(async (frame: Float32Array) => {
          await behind;
          return quick.speech(frame);
        }),
      });
      await t.feed(1, 0.3);
      behind = new Promise((r) => (caughtUp = r));
      await t.feed(1); // the end of the first
      await t.feed(1.5, 0.4); // and the start of the second, all still waiting
      expect(t.events.utterance).not.toHaveBeenCalled();
      caughtUp();
      await tick();
      expect(t.events.utterance).toHaveBeenCalledTimes(1);
      expect(t.events.hearing.mock.calls).toEqual([[true], [false], [true]]);
      await t.feed(1);
      expect(t.events.utterance).toHaveBeenCalledTimes(2);
      const [first, second] = t.phrases().map(([wav]) => spoken(wav));
      expect(first?.loud).toBeCloseTo(1, 1); // none of the second is in the first
      expect(second?.loud).toBeCloseTo(1.5, 1);
    });

    it('goes by loudness, and says so, when the detector does not load', async () => {
      const t = setup(undefined, () => Promise.reject(new Error('no wasm')));
      await t.listener.start();
      await t.feed(1, 0.3);
      await t.feed(PAUSE_SECONDS + 0.2);
      expect(t.events.utterance).toHaveBeenCalledTimes(1);
      expect(t.events.notice).toHaveBeenCalledExactlyOnceWith(NO_DETECTOR);
    });

    it('goes by loudness, and says so, when the detector fails or falls behind', async () => {
      const broken = {
        ...fakeDetector(),
        speech: vi.fn(async (): Promise<number> => Promise.reject(new Error('broke'))),
      };
      const stuck = { ...fakeDetector(), speech: vi.fn(() => new Promise<number>(() => {})) };
      for (const [detector, wait] of [
        [broken, 0.2],
        [stuck, 4],
      ] as const) {
        const t = await start(detector);
        await t.feed(wait);
        expect(t.events.notice).toHaveBeenCalledExactlyOnceWith(NO_DETECTOR);
        expect(detector.release).toHaveBeenCalledTimes(1);
        await t.feed(1, 0.3);
        await t.feed(PAUSE_SECONDS + 0.2);
        expect(t.events.utterance).toHaveBeenCalledTimes(1);
      }
    });

    it('lets the detector go when stopped, also when it loads after that', async () => {
      const t = await start(fakeDetector());
      t.listener.stop();
      expect(t.detector.release).toHaveBeenCalledTimes(1);
      const late = fakeDetector();
      let loaded!: (detector: Detector) => void;
      const other = setup(undefined, () => new Promise((r) => (loaded = r)));
      await other.listener.start();
      other.listener.stop();
      loaded(late);
      await tick();
      expect(late.release).toHaveBeenCalledTimes(1);
      expect(other.events.notice).not.toHaveBeenCalled();
    });

    it('notices someone talking over Jarvis, once, and keeps nothing of it', async () => {
      const t = await start(fakeDetector());
      t.listener.mute(true, true);
      await t.feed(2, 0.1);
      await t.feed(0.2, 0.3); // a cough
      await t.feed(1, 0.1);
      expect(t.events.interrupted).not.toHaveBeenCalled();
      await t.feed(0.3, 0.3);
      expect(t.events.interrupted).toHaveBeenCalledTimes(1);
      t.listener.mute(false); // Jarvis has stopped
      await t.feed(TAIL_SECONDS, 0.3);
      await t.feed(3);
      expect([t.events.hearing.mock.calls, t.events.utterance.mock.calls]).toEqual([[], []]);
      expect(t.phrases()).toEqual([]);
    });

    it('sends nothing of speech that runs on through the tail, and all of what follows a pause', async () => {
      const detected = async () => fakeDetector();
      for (const [size, interruptible, load] of [
        [1000, true, detected],
        [1024, false, detected],
        [1601, true, detected],
        [1024, true, undefined],
      ] as const) {
        const t = setup(undefined, load);
        await t.listener.start();
        await tick();
        t.listener.mute(true, interruptible);
        await t.play(0.3, RATE, size);
        t.listener.mute(false);
        // One unbroken voice, 0.3 up to the end of the tail and 0.6 after it; a pause; then a sentence at 0.8.
        await t.play([0.3, 0.6], [TAIL_SECONDS * RATE, 2 * RATE], size);
        expect(t.events.waiting.mock.calls).toEqual([[true]]);
        await t.play([0, 0.8], [0.5 * RATE, 2 * RATE], size);
        expect(t.events.waiting.mock.calls).toEqual([[true], [false]]);
        await t.feed(1.5);
        expect(t.events.utterance).toHaveBeenCalledTimes(1);
        const near = (level: number) => (sample: number) => Math.abs(sample / 32767 - level) < 0.01;
        const sent = t.send.mock.calls.slice(1).flatMap(([wav]) => [...new Int16Array(wav.slice(44))]);
        expect([sent.filter(near(0.3)), sent.filter(near(0.6))]).toEqual([[], []]);
        expect(t.phrases().map(([wav]) => [...new Int16Array(wav.slice(44))].filter(near(0.8)).length)).toEqual([
          2 * RATE,
        ]);
      }
    });

    it('needs the whole silence, in one stretch, before it listens', async () => {
      const t = await start(fakeDetector());
      t.listener.mute(true, true);
      t.listener.mute(false);
      await t.feed(TAIL_SECONDS, 0.3);
      for (let i = 0; i < 6; i++) {
        await t.feed(0.3, 0.3);
        await t.feed(ONSET_SILENCE_SECONDS - 0.1); // a breath
      }
      expect(t.events.hearing).not.toHaveBeenCalled();
      expect(t.events.waiting.mock.calls).toEqual([[true]]);
      await t.feed(0.3);
      await t.feed(1, 0.3);
      await t.feed(1);
      expect(spoken(t.phrases()[0]?.[0] as ArrayBuffer).loud).toBeCloseTo(1, 1);
    });

    it('keeps the start of a sentence when the detector is behind in the pause', async () => {
      const quick = fakeDetector();
      let behind = Promise.resolve();
      let caughtUp!: () => void;
      const t = await start({
        ...quick,
        speech: vi.fn(async (frame: Float32Array) => {
          await behind;
          return quick.speech(frame);
        }),
      });
      t.listener.mute(true, true);
      t.listener.mute(false);
      await t.feed(TAIL_SECONDS + 0.5, 0.3);
      behind = new Promise((r) => (caughtUp = r));
      await t.feed(0.5);
      await t.feed(1, 0.4);
      caughtUp();
      await tick();
      await t.feed(1);
      expect(spoken(t.phrases()[0]?.[0] as ArrayBuffer).loud).toBeCloseTo(1, 1);
    });

    it('takes the soft end of a word for speech, not for the silence', async () => {
      const t = await start({ ...fakeDetector(), speech: vi.fn(async (frame: Float32Array) => frame[0] ?? 0) });
      t.listener.mute(true, true);
      t.listener.mute(false);
      await t.feed(TAIL_SECONDS + 1, 0.4);
      expect(t.events.waiting.mock.calls).toEqual([[true]]);
    });

    it('says nothing about waiting when nobody speaks', async () => {
      const t = await start(fakeDetector());
      t.listener.mute(true, true);
      t.listener.mute(false);
      await t.feed(3, 0.1);
      expect(t.events.waiting).not.toHaveBeenCalled();
    });

    it('starts the tail again when Jarvis goes on', async () => {
      const t = await start(fakeDetector());
      t.listener.mute(true, true);
      t.listener.mute(false);
      await t.feed(0.5);
      t.listener.mute(true, true);
      await t.feed(0.5, 0.3);
      expect(t.events.interrupted).toHaveBeenCalledTimes(1); // no tail is left over
      t.listener.mute(false);
      await t.feed(TAIL_SECONDS, 0.3);
      await t.feed(2);
      expect(t.events.utterance).not.toHaveBeenCalled();
    });

    it('stays deaf while Jarvis speaks when talking over it is not asked for, or cannot be told', async () => {
      const t = await start(fakeDetector());
      t.listener.mute(true);
      await t.feed(2, 0.3);
      const plain = setup();
      await plain.listener.start();
      plain.listener.mute(true, true);
      await plain.feed(2, 0.3);
      for (const { events } of [t, plain])
        expect([events.hearing.mock.calls, events.interrupted.mock.calls]).toEqual([[], []]);
    });
  });
});
