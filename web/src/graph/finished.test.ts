import { describe, expect, it } from 'vitest';
import type { FinishedWork } from '../../../shared/types';
import { unfinished } from './finished';
import { node } from './fixtures';

const work = (id: string, status: FinishedWork['status']): FinishedWork => ({ id, label: id, kind: 'agent', status });

const nodes = [
  node('hub', 'hub', null),
  node('p', 'product', 'hub', { meta: { count: 3, note: '3 open · 1 needs you' } }),
  node('done', 'item', 'p', { status: 'finished' }),
  node('child', 'agent', 'done', { status: 'live' }),
  node('grandchild', 'shell', 'done', { status: 'finished' }),
  node('under', 'item', 'grandchild', { status: 'waiting' }),
  node('run', 'agent', 'p', { status: 'finished' }),
  node('broke', 'agent', 'p', { status: 'failed', dimmed: true }),
  node('clean', 'group', 'p', { status: 'finished', finished: [work('a', 'finished')] }),
  node('mixed', 'group', 'hub', { status: 'finished', finished: [work('b', 'finished'), work('c', 'failed')] }),
  node('v', 'vertical', 'p'),
  node('last', 'agent', 'v', { status: 'finished' }),
];

const drawn = unfinished(nodes);
const by = (id: string) => drawn.find((n) => n.id === id);

describe('finished work', () => {
  it('is never drawn, whatever its kind or depth, and neither is a section left empty by it', () => {
    expect(drawn.map((n) => n.id)).toEqual(['hub', 'p', 'child', 'under', 'broke']);
    expect(drawn.some((n) => n.status === 'finished')).toBe(false);
  });

  it('keeps what was open under it, on the nearest unfinished ancestor', () => {
    expect(by('child')?.parentId).toBe('p');
    expect(by('under')?.parentId).toBe('p');
  });

  it('keeps a node that failed itself, but no group, even one holding failures', () => {
    expect(by('broke')?.status).toBe('failed');
    expect(drawn.some((n) => n.kind === 'group')).toBe(false);
  });

  it('is taken out of the open totals', () => {
    expect(by('p')?.meta).toEqual({ count: 2, note: '2 open · 1 needs you' });
  });
});
