import type { BackgroundWork } from '../../shared/types';

/** What the bar warns about, or nothing: "1 failed, 1 stopped". */
export const backgroundTrouble = (work: BackgroundWork[]): string =>
  (['failed', 'stopped'] as const)
    .map((status) => ({ status, count: work.filter((w) => w.status === status).length }))
    .filter(({ count }) => count)
    .map(({ status, count }) => `${count} ${status}`)
    .join(', ');
