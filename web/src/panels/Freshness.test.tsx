import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { NodeKind, Snapshot } from '../../../shared/types';
import { Header } from '../Header';
import { BoardNotice, Freshness, type Refresh } from './Freshness';
import { node, snapshot } from './testKit';

const NOW = Date.parse('2020-01-01T12:00:00Z');
const before = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
beforeEach(() => vi.useFakeTimers({ now: NOW }));
afterEach(() => vi.useRealTimers());

const line = (kind: NodeKind, patch: Partial<Snapshot> = {}, fromBoard?: true) => {
  const view = render(<Freshness node={node({ kind, ...(fromBoard && { fromBoard }) })} snapshot={snapshot(patch)} />);
  const text = view.container.textContent;
  view.unmount();
  return text;
};

it('says how current each kind of panel is, and calls only what is read all the time live', () => {
  const refresh = { running: false };
  expect(['agent', 'shell', 'session'].map((kind) => line(kind as NodeKind))).toEqual(['Live', 'Live', 'Live']);
  expect(line('item', { boardAt: before(0), refresh: { running: true } }, true)).toBe('Checking for changes…');
  expect(line('item', { boardAt: before(0), refresh }, true)).toBe('Checked just now');
  expect(line('item', { boardAt: before(4) }, true)).toBe('Copied 4 min ago');
  expect(line('item', { boardAt: before(4), refresh })).toBe('');
});

it('gives tickets their own time, whatever the board says, and is plain when it is over an hour old', () => {
  const boardAt = before(0);
  expect(line('ticket', { boardAt, ticketsAt: before(60) })).toBe('Tickets and pull requests checked 1 h ago');
  expect(line('repo', { boardAt, ticketsAt: before(130) })).toBe(
    'Tickets and pull requests checked 2 h ago. That is over an hour ago, so the status here may be wrong.',
  );
  expect(line('ticket', { boardAt })).toBe('Not known when Tickets and pull requests were last checked');
});

it('warns about the board only when it is stale, says why, and can try again', async () => {
  const refresh = vi.fn<Refresh>(() => Promise.resolve('wait'));
  const show = (patch: Partial<Snapshot>) => <BoardNotice snapshot={snapshot(patch)} refresh={refresh} />;
  const { container, rerender } = render(show({ boardAt: before(5), refresh: { running: false } }));
  expect(container.textContent).toBe('');

  const failed = { running: false, error: 'the command ended with code 1' };
  rerender(show({ boardAt: before(5), boardStale: true, refresh: failed }));
  expect(container.textContent).toContain(
    'It was copied 5 min ago, and the last check failed: the command ended with code 1.',
  );
  await act(() => fireEvent.click(screen.getByRole('button', { name: 'Try again' })));
  expect(refresh).toHaveBeenCalledOnce();
  expect(container.textContent).toContain('Try again shortly');

  rerender(show({ boardAt: before(12), boardStale: true, refresh: { running: true } }));
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Checking…' }).disabled).toBe(true);
  // A setup without the refresh has nothing to try.
  rerender(show({ boardAt: before(12), boardStale: true }));
  expect(container.textContent).toContain('It was copied 12 min ago.');
  expect(screen.queryByRole('button')).toBeNull();
});

it('puts the same warning in the top bar', () => {
  const bar = (patch: Partial<Snapshot>) => (
    <Header
      snapshot={snapshot({ boardAt: before(11), ...patch })}
      connected
      voice={{ state: 'off' }}
      open={null}
      onConversation={() => {}}
      onHidden={() => {}}
      onNeeds={() => {}}
      onBackground={() => {}}
      refresh={() => Promise.resolve('running')}
    />
  );
  const board = () => screen.getByRole('button', { name: /^Board/ }).getAttribute('aria-label');
  const { rerender } = render(bar({ boardStale: true, refresh: { running: false } }));
  expect(board()).toBe('Board copied 11 min ago, may be out of date');
  expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  rerender(bar({ boardStale: true, refresh: { running: false, error: 'x' } }));
  expect(board()).toBe('Board copied 11 min ago, last check failed: x');
  rerender(bar({ refresh: { running: false } }));
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
});
