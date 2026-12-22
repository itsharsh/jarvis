import path from 'node:path';

export const inside = (dir, roots) =>
  typeof dir === 'string' && roots.some((r) => dir === r || dir.startsWith(r + path.sep));
