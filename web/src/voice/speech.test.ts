import { describe, expect, it } from 'vitest';
import { interrupts, isSpeech } from './speech';

const run = (chance: number, frames: number) => Array.from({ length: frames }, () => chance);

describe('isSpeech', () => {
  it('needs more to start than to go on', () => {
    expect([isSpeech(0.4, false), isSpeech(0.4, true), isSpeech(0.5, false), isSpeech(0.3, true)]).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });
});

describe('interrupts', () => {
  it('wants about a quarter of a second of sure speech', () => {
    expect(interrupts([])).toBe(false);
    expect(interrupts(run(0.95, 7))).toBe(false);
    expect(interrupts(run(0.95, 8))).toBe(true);
    expect(interrupts([...run(0.95, 4), ...run(0.1, 3), ...run(0.95, 4)])).toBe(true); // a gap between two words
  });

  it('is not set off by a click, a cough, a murmur or speech long past', () => {
    expect(interrupts([0.1, 0.99, 0.1, 0.1])).toBe(false);
    expect(interrupts([...run(0, 10), ...run(0.9, 6), ...run(0, 10)])).toBe(false);
    expect(interrupts(run(0.7, 60))).toBe(false);
    expect(interrupts([...run(0.95, 7), ...run(0, 15), ...run(0.95, 7)])).toBe(false);
  });
});
