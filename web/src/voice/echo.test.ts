import { describe, expect, it } from 'vitest';
import { ECHO, overlap, UNSURE } from './echo';

const SPOKEN =
  'The daily report is ready and I sent it to the team. Three tests failed on the first run, so I ran them again. Should I start on the weekly one now?';

describe('overlap', () => {
  it('is high for what Jarvis said, also from the middle and with a few words misheard', () => {
    for (const heard of [
      'The daily report is ready and I sent it to the team.',
      'failed on the first run so I ran them again',
      'daily report is reading and I sent it to a team',
      '3 tests failed on the first run',
      'Weekly one now?',
    ])
      expect(overlap(heard, SPOKEN), heard).toBeGreaterThanOrEqual(ECHO);
  });

  it('is low for what a person says over it, also about the same things', () => {
    for (const heard of [
      'Wait, do the other one.',
      'No, not the weekly one, show me the failed tests first.',
      'Stop.',
      'Hold on, who did you send it to?',
      'Yes, please.',
    ])
      expect(overlap(heard, SPOKEN), heard).toBeLessThan(UNSURE);
  });

  it('wants the words close together and in order, and is 0 without any', () => {
    expect(overlap('the team should start on it', SPOKEN)).toBeLessThan(ECHO);
    expect(overlap('team the to it sent', SPOKEN)).toBeLessThan(ECHO);
    expect([overlap('', SPOKEN), overlap('Stop.', '')]).toEqual([0, 0]);
  });
});
