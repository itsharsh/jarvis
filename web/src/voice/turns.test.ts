import { describe, expect, it } from 'vitest';
import { afterTail, mayInterrupt, microphone, TAIL_SECONDS, verdict } from './turns';

describe('microphone', () => {
  it('goes by the sound of the natural voice, not by what is still to be said', () => {
    expect(microphone({ state: 'speaking', interruptible: true, audible: true }, true)).toEqual([true, true]);
    expect(microphone({ state: 'speaking', interruptible: true }, true)).toEqual([false, true]); // being made
    expect(microphone({ state: 'idle', audible: true }, true)).toEqual([true, true]); // cut off, still sounding
    expect(microphone({ state: 'idle' }, true)[0]).toBe(false);
  });

  it('is closed all the time Jarvis speaks with the system voice, or once interrupting is off', () => {
    expect(microphone({ state: 'speaking' }, true)).toEqual([true, false]);
    expect(microphone({ state: 'speaking', interruptible: true }, false)).toEqual([true, false]);
    expect(microphone({ state: 'idle', audible: true }, false)).toEqual([true, false]);
    expect(microphone({ state: 'idle' }, false)[0]).toBe(false);
  });
});

describe('afterTail', () => {
  it('drops exactly the samples that are still in the tail', () => {
    const block = Float32Array.of(1, 2, 3, 4);
    expect(afterTail(block, 6)).toEqual([Float32Array.of(), 2]);
    expect(afterTail(block, 4)).toEqual([Float32Array.of(), 0]);
    expect(afterTail(block, 3)).toEqual([Float32Array.of(4), 0]);
    expect(afterTail(block, 0)).toEqual([block, 0]);
    expect(TAIL_SECONDS).toBe(0.7);
  });
});

describe('verdict', () => {
  it('is a person once something is sent, and a false stop when the time is up with nobody speaking', () => {
    expect(verdict({ sent: true, due: false, active: true })).toBe('person');
    expect(verdict({ sent: true, due: true, active: false })).toBe('person');
    expect(verdict({ sent: false, due: false, active: false })).toBe('open');
    expect(verdict({ sent: false, due: true, active: true })).toBe('open'); // a long sentence, or its text
    expect(verdict({ sent: false, due: true, active: false })).toBe('false stop');
  });

  it('ends interrupting at the second false stop', () => {
    expect([0, 1, 2, 3].map(mayInterrupt)).toEqual([true, true, false, false]);
  });
});
