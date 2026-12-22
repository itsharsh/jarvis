import { describe, expect, it } from 'vitest';
import type { TreeNode } from '../../../shared/types';
import { node } from './fixtures';
import { importance, lines, marks } from './importance';
import { arrange, CARD_LIMIT, describe as summarise } from './scene';

const NOW = '2026-05-10';
const item = (id: string, meta: TreeNode['meta'] = {}, extra: Partial<TreeNode> = {}) =>
  node(id, 'item', 'board', { itemId: id, meta, ...extra });
const map = (...rest: TreeNode[]) => [
  node('hub', 'hub', null),
  node('board', 'product', 'hub', { label: 'Action board' }),
  ...rest,
];
const byOrder = (tree: TreeNode[]) => [...marks(tree, NOW)].sort((a, b) => a[1].order - b[1].order).map(([id]) => id);

describe('importance', () => {
  it('names the reason: due, blocked or failed, p1, then waiting', () => {
    const reason = (meta: TreeNode['meta'], status: TreeNode['status'] = 'none') =>
      importance({ status, ...(meta && { meta }) }, NOW)?.reason;
    expect(reason({ due: NOW, prio: 'p1' })).toBe('Due today');
    expect(reason({ due: '2026-05-01' })).toBe('Overdue');
    expect(reason({ due: '2026-05-11' })).toBeUndefined();
    expect(reason({ prio: 'p1' }, 'failed')).toBe('Failed');
    expect(reason({ blocked: 'over the limit' })).toBe('Blocked');
    expect(reason({ prio: 'p1' }, 'waiting')).toBe('P1');
    expect(reason({}, 'waiting')).toBe('Needs your answer');
    expect(reason({ rank: 5 })).toBe('Top priority');
    expect(reason({ rank: 6 })).toBeUndefined();
    expect(reason({ prio: 'p1', due: NOW }, 'finished')).toBeUndefined();
    expect(reason({ prio: 'p1' }, 'closing')).toBeUndefined();
  });

  it('does not rank a ticket by a quick item that is closing', () => {
    const quick = (status: TreeNode['status']) =>
      map(
        node('fast', 'unblocks', 'hub'),
        node('q', 'item', 'fast', { status }),
        node('t', 'ticket', 'board', { meta: { related: ['q'] } }),
      );
    expect(byOrder(quick('idle'))).toEqual(['q', 't']);
    expect(byOrder(quick('closing'))).toEqual([]);
  });

  it('puts what is due first, then follows the board rank, then the reason', () => {
    const tree = map(
      item('second', { rank: 2 }),
      item('unranked-p1', { prio: 'p1' }),
      item('first', { rank: 1 }),
      item('due', { rank: 9, due: NOW }),
      item('unranked-wait', {}, { status: 'waiting' }),
      item('plain', { rank: 40 }),
    );
    expect(byOrder(tree)).toEqual(['due', 'first', 'second', 'unranked-p1', 'unranked-wait']);
  });

  it('names an alert once, with how many are like it', () => {
    const tree = map(
      item('later', { rank: 4, prio: 'p1', alike: 'alert-1' }),
      item('best', { rank: 2, prio: 'p1', alike: 'alert-1', why: 'Errors are up', home: 'Atlas' }),
      item('quiet', { rank: 30, alike: 'alert-1' }),
    );
    const found = marks(tree, NOW);
    expect(found.get('best')).toMatchObject({ alike: 3, repeat: false });
    expect(found.get('later')).toMatchObject({ repeat: true });
    expect(lines(found.get('best') as NonNullable<ReturnType<typeof found.get>>)).toEqual([
      'P1 · Errors are up',
      'Atlas · 3 alerts like this',
    ]);
    const info = summarise(tree, NOW);
    expect(info.get('board')?.hot).toBe(1);
  });

  it('gives a ticket the best of its linked items and says what it relates to', () => {
    const tree = map(
      node('t', 'ticket', 'hub', { ticketKey: 'EX-1', meta: { related: ['linked'] } }),
      item('linked', { rank: 1, prio: 'p1', ticket: 'EX-1' }),
      item('loose', { prio: 'p1' }),
    );
    const found = marks(tree, NOW);
    expect(found.get('t')).toMatchObject({ reason: 'P1', from: 'linked', relates: 'EX-1' });
    expect(found.get('linked')?.relates).toBe('EX-1');
    expect(found.get('loose')?.relates).toBe('Action board');
  });

  it('writes out every P0 and the first three P1 in an opened branch', () => {
    const p1 = Array.from({ length: 12 }, (_, i) => item(`i${i}`, { rank: 12 - i, prio: 'p1' }));
    const p0 = Array.from({ length: 10 }, (_, i) => item(`z${i}`, { prio: 'p0' }));
    const written = (tree: TreeNode[]) =>
      [...arrange(summarise(tree, NOW), 'board', { width: 1440, height: 850 })]
        .filter(([, t]) => t.card)
        .map(([id]) => id);
    expect(written(map(...p1)).sort()).toEqual(['i10', 'i11', 'i9']);
    expect(written(map(...p1, ...p0)).filter((id) => id.startsWith('z'))).toHaveLength(10);
  });

  it(`keeps ${CARD_LIMIT} written-out nodes in an opened branch apart`, () => {
    const three = (name: string, meta: TreeNode['meta']) =>
      [1, 2, 3].map((n) => item(`${name}${n}`, { ...meta, rank: n }));
    const tree = map(...three('a', { prio: 'p0' }), ...three('b', { prio: 'p1' }), ...three('c', {}));
    for (const screen of [
      { width: 1440, height: 850 },
      { width: 390, height: 780 },
    ]) {
      const targets = arrange(summarise(tree, NOW), 'board', screen);
      const cards = [...targets].filter(([, t]) => t.card).map(([id]) => id);
      expect(cards).toHaveLength(CARD_LIMIT);
      const rows = cards.map((id) => targets.get(id) as NonNullable<ReturnType<typeof targets.get>>);
      for (const a of rows)
        for (const b of rows)
          if (a !== b && a.label === b.label) expect(Math.abs(a.y - b.y)).toBeGreaterThanOrEqual(50);
    }
  });
});
