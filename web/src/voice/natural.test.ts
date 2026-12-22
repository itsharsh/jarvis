import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNatural, SLOW_MS, type FromWorker } from './natural';

const settle = () => vi.advanceTimersByTimeAsync(0);

function setup(resume = async () => {}) {
  const worker = {
    onmessage: null as ((event: { data: FromWorker }) => void) | null,
    onerror: null as (() => void) | null,
    postMessage: vi.fn(),
    terminate: vi.fn(),
  };
  const played: { onended: (() => void) | null; start: () => void; stop: () => void; samples: number }[] = [];
  const context = {
    destination: {},
    resume,
    close: vi.fn(async () => {}),
    createBuffer: (_: number, length: number) => ({ length, copyToChannel: vi.fn() }),
    createBufferSource: () => {
      const source = {
        buffer: null as { length: number } | null,
        onended: null,
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
        get samples() {
          return source.buffer?.length ?? 0;
        },
      };
      played.push(source);
      return source;
    },
  };
  const lost = vi.fn();
  const heard: boolean[] = []; // what it said about its sound
  const engine = createNatural(lost, (on) => heard.push(on), {
    worker: () => worker as never,
    context: () => context as never,
  });
  const tell = async (data: FromWorker) => {
    worker.onmessage?.({ data });
    await settle();
  };
  const sound = (length: number) => tell({ sound: new Float32Array(length) });
  const asked = () => worker.postMessage.mock.calls.map(([m]) => (m as { text: string }).text);
  return { engine, heard, worker, context, played, lost, tell, sound, asked };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('createNatural', () => {
  it('plays a sentence while the next one is made, and says when it has ended', async () => {
    const t = setup();
    const done = vi.fn();
    t.engine.speak('One.', done);
    t.engine.prepare('Two.');
    t.engine.prepare('Two.');
    expect(t.asked()).toEqual([]); // still loading
    await t.tell({ ready: true });
    expect(t.asked()).toEqual(['One.']); // one at a time, so an interruption leaves little to finish
    await t.sound(10);
    expect(t.asked()).toEqual(['One.', 'Two.']);
    expect(t.played.map((p) => p.samples)).toEqual([10]);
    await t.sound(20);
    expect(t.played).toHaveLength(1);
    t.played[0]?.onended?.();
    expect(done).toHaveBeenCalledTimes(1);
    t.engine.speak('Two.', done);
    await settle();
    expect(t.asked()).toHaveLength(2); // it was ready
    expect(t.played.map((p) => p.samples)).toEqual([10, 20]);
  });

  it('is silent at once when hushed, and drops what was being made', async () => {
    const t = setup();
    const done = vi.fn();
    await t.tell({ ready: true });
    t.engine.speak('One.', done);
    await t.sound(10);
    t.engine.prepare('Two.');
    t.engine.prepare('Three.');
    t.engine.hush();
    expect(t.played[0]?.stop).toHaveBeenCalled();
    t.played[0]?.onended?.();
    expect(done).not.toHaveBeenCalled();
    t.engine.speak('Four.', done);
    await t.sound(20); // the second, which was under way
    expect(t.played).toHaveLength(1);
    expect(t.asked()).toEqual(['One.', 'Two.', 'Four.']);
    await t.sound(40);
    expect(t.played[1]?.samples).toBe(40);
    expect(t.lost).not.toHaveBeenCalled();
  });

  it('is audible while its sound plays, not while it is made, and until it has really ended', async () => {
    const t = setup();
    await t.tell({ ready: true });
    t.engine.speak('One.', () => t.engine.speak('Two.', vi.fn()));
    t.engine.prepare('Two.');
    t.engine.prepare('Three.');
    expect(t.heard).toEqual([]);
    await t.sound(10);
    expect(t.heard).toEqual([true]);
    t.played[0]?.onended?.();
    expect(t.heard).toEqual([true, false]); // the second is still being made
    await t.sound(20);
    expect(t.heard).toEqual([true, false, true]);
    t.engine.hush();
    expect(t.heard).toHaveLength(3); // told to stop, not silent yet
    t.engine.speak('Four.', vi.fn());
    await t.sound(30); // the third, which was under way
    await t.sound(40);
    expect(t.heard).toHaveLength(4);
    t.played[1]?.onended?.();
    expect(t.heard.at(-1)).toBe(true); // the fourth plays by now
    t.engine.close();
    expect(t.heard.at(-1)).toBe(false);
    const { length } = t.heard;
    t.played[2]?.onended?.();
    expect(t.heard).toHaveLength(length);
  });

  it('gives up when it cannot load, fails, or keeps the person waiting', async () => {
    const failed = setup();
    await failed.tell({ failed: 'no model' });
    expect(failed.lost).toHaveBeenCalledTimes(1);

    const broken = setup();
    broken.worker.onerror?.();
    expect(broken.lost).toHaveBeenCalledTimes(1);

    const slow = setup();
    slow.engine.speak('One.', vi.fn());
    await vi.advanceTimersByTimeAsync(SLOW_MS - 1);
    expect(slow.lost).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(slow.lost).toHaveBeenCalledTimes(1);

    const blocked = setup(() => new Promise(() => {})); // the browser will not start the sound
    await blocked.tell({ ready: true });
    blocked.engine.speak('One.', vi.fn());
    await blocked.sound(10);
    await vi.advanceTimersByTimeAsync(SLOW_MS);
    expect(blocked.lost).toHaveBeenCalledTimes(1);
  });

  it('gives loading and each sentence their own time, and never hurries one that is not due', async () => {
    const t = setup();
    t.engine.speak('One.', vi.fn());
    await vi.advanceTimersByTimeAsync(SLOW_MS - 1);
    await t.tell({ ready: true });
    await vi.advanceTimersByTimeAsync(SLOW_MS - 1);
    expect(t.lost).not.toHaveBeenCalled();
    t.engine.prepare('Two.');
    await t.sound(10);
    await vi.advanceTimersByTimeAsync(SLOW_MS * 2); // the first is still being said
    expect(t.lost).not.toHaveBeenCalled();

    t.engine.hush();
    t.engine.speak('Three.', vi.fn()); // must wait for the second, which is under way
    await vi.advanceTimersByTimeAsync(SLOW_MS - 1);
    await t.sound(20);
    await vi.advanceTimersByTimeAsync(SLOW_MS - 1);
    expect(t.lost).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(t.lost).toHaveBeenCalledTimes(1);
  });

  it('closes the sound when there can be no worker', () => {
    const close = vi.fn(async () => {});
    const worker = () => {
      throw new Error('no workers here');
    };
    expect(() => createNatural(vi.fn(), vi.fn(), { worker, context: () => ({ close }) as never })).toThrow(
      'no workers here',
    );
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('lets go of everything when closed, and reports nothing afterwards', async () => {
    const t = setup();
    t.engine.speak('One.', vi.fn());
    t.engine.close();
    expect(t.worker.terminate).toHaveBeenCalled();
    expect(t.context.close).toHaveBeenCalled();
    await t.tell({ failed: 'late' });
    await vi.advanceTimersByTimeAsync(SLOW_MS * 2);
    expect(t.lost).not.toHaveBeenCalled();
  });
});
