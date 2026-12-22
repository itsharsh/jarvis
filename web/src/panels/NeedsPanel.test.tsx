import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ClosingSession, TreeNode } from '../../../shared/types';
import { needsYou, startHere } from '../needs';
import { NeedsPanel } from './NeedsPanel';
import { node } from './testKit';

const NOW = '2026-05-10';
const decision = { choice: 'drop' as const, at: 1 };
const session = (id: string, items: ClosingSession['items'], closed = false): ClosingSession => ({
  id,
  title: `Session ${id}`,
  closed,
  state: 'open',
  items,
});
const item = (itemId: string, meta: TreeNode['meta'], parentId = 'board', status: TreeNode['status'] = 'idle') =>
  node({ id: `i:${itemId}`, kind: 'item', itemId, label: `Task ${itemId}`, parentId, status, ...(meta && { meta }) });
const many = (name: string, count: number, meta: TreeNode['meta'], parentId?: string) =>
  Array.from({ length: count }, (_, i) => item(`${name}${i + 1}`, { ...meta, rank: 10 + i }, parentId));

const nodes = [
  node({ id: 'board', kind: 'product' }),
  node({ id: 'quick', kind: 'unblocks' }),
  ...many('Z', 5, { prio: 'p0' }),
  ...many('P', 5, { prio: 'p1' }),
  ...many('Q', 4, { prio: 'p3' }, 'quick'),
  item('W', { why: 'Paint' }, 'board', 'waiting'),
  item('plain', { prio: 'p2', rank: 50 }),
];
const closing = [
  session('1', [
    { itemId: 'B1', title: 'Shed', decision },
    { itemId: 'B2', title: 'Gate', question: 'Oil the gate?' },
    { itemId: 'B3', title: 'Fence' },
  ]),
  session('2', [{ itemId: 'B4', title: 'Roof', decision }]),
  session('3', [{ itemId: 'B5', title: 'Door' }]),
  session('4', [], true),
];
const ids = (list: { id: string }[]) => list.map((n) => n.id.replace('i:', ''));

describe('what needs the user', () => {
  it('counts every open session decision, and a decided session as one click', () => {
    expect(needsYou({ nodes, closing })).toBe(5);
  });

  it('shows every P0 and the first three of each other kind, losing none', () => {
    const groups = startHere({ nodes, closing }, NOW);
    expect(groups.map((g) => [g.title, ids(g.first), ids(g.more)])).toEqual([
      ['P0', ['Z1', 'Z2', 'Z3', 'Z4', 'Z5'], []],
      ['Quick unblocks', ['Q1', 'Q2', 'Q3'], ['Q4']],
      ['P1', ['P1', 'P2', 'P3'], ['P4', 'P5']],
      ['Everything else', ['W', 'close:2', 'close:3'], ['close:1']],
    ]);
    expect(groups[3]?.first.map((n) => n.detail)).toEqual([
      'W · Needs your answer · Paint',
      'All decided. Open it to have it checked, then close it',
      '1 to decide. Door',
    ]);
    expect(groups[3]?.more[0]?.detail).toBe('2 to decide. First: Oil the gate?');
  });

  it('names a repeated alert once and keeps the repeats behind the button, for a P0 too', () => {
    const alerts = ['a', 'b'].map((id, i) => item(id, { prio: 'p1', rank: i, alike: 'x' }));
    const [p1] = startHere({ nodes: [...alerts, item('c', { prio: 'p1', rank: 9 })] }, NOW);
    expect([ids(p1?.first ?? []), ids(p1?.more ?? [])]).toEqual([['a', 'c'], ['b']]);
    expect(p1?.first[0]?.detail).toContain('2 alerts like this');
    const [p0] = startHere({ nodes: alerts.map((n) => ({ ...n, meta: { ...n.meta, prio: 'p0' } })) }, NOW);
    expect([ids(p0?.first ?? []), ids(p0?.more ?? [])]).toEqual([['a'], ['b']]);
  });

  it('does not hide a repeat that waits for an answer', () => {
    const twins = [
      item('a', { prio: 'p1', rank: 1, alike: 'x' }),
      item('b', { prio: 'p1', rank: 2, alike: 'x' }, 'board', 'waiting'),
    ];
    const [p1] = startHere({ nodes: twins }, NOW);
    expect([ids(p1?.first ?? []), p1?.more]).toEqual([['a', 'b'], []]);
  });

  it('lists a waiting ticket in place of the idle item that ranks it, and both when both wait', () => {
    const ticket = node({
      id: 't',
      kind: 'ticket',
      ticketKey: 'AB-1',
      parentId: 'board',
      status: 'waiting',
      meta: { related: ['i:a'] },
    });
    const rows = (status: TreeNode['status']) =>
      startHere({ nodes: [ticket, item('a', { prio: 'p1' }, 'board', status)] }, NOW).flatMap((g) => ids(g.first));
    expect(rows('idle')).toEqual(['t']);
    expect(rows('waiting').sort()).toEqual(['a', 't']);
  });

  it('puts sessions at rest after what is counted', () => {
    const agents = [1, 2, 3].map((n) => node({ id: `s${n}`, kind: 'agent', status: 'waiting' }));
    const wait = item('W', undefined, 'board', 'waiting');
    const [rest] = startHere({ nodes: [...agents, wait], closing: [session('3', closing[2]?.items ?? [])] }, NOW);
    expect([ids(rest?.first ?? []), ids(rest?.more ?? [])]).toEqual([
      ['W', 'close:3', 's1'],
      ['s2', 's3'],
    ]);
  });

  it('leaves out a session while its check runs', () => {
    const decided = { ...session('2', [{ itemId: 'B4', title: 'Roof', decision }]), state: 'checking' as const };
    const seen = (s: ClosingSession) => [needsYou({ nodes: [], closing: [s] }), startHere({ nodes: [], closing: [s] })];
    expect(seen(decided)).toEqual([0, []]);
    expect(seen({ ...decided, review: true })[0]).toBe(1);
    expect(seen({ ...decided, state: 'ready' })[0]).toBe(1);
  });

  it('opens the place where each is answered, and the others on request', () => {
    const onSelect = vi.fn();
    const groups = startHere({ nodes, closing }, NOW);
    render(<NeedsPanel total={5} groups={groups} onSelect={onSelect} onClose={() => {}} />);
    const p1 = within(screen.getByRole('list', { name: 'P1' }));
    expect(p1.getAllByRole('listitem')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Show 2 more' }));
    expect(p1.getAllByRole('listitem')).toHaveLength(5);
    fireEvent.click(p1.getByRole('button', { name: 'Task P5' }));
    fireEvent.click(screen.getByRole('button', { name: 'Session 2' }));
    expect(onSelect.mock.calls).toEqual([['i:P5'], ['close:2']]);
  });

  it('says so when nothing does', () => {
    render(<NeedsPanel total={0} groups={startHere({ nodes: [] })} onSelect={() => {}} onClose={() => {}} />);
    expect(screen.getByText('Nothing needs you right now')).toBeTruthy();
  });
});
