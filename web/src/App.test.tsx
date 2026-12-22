import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Snapshot } from '../../shared/types';
import { App } from './App';
import { node } from './graph/fixtures';
import { stubLayout, stubWebGL } from './graph/jsdomLayout';
import { okSend, snapshot } from './panels/testKit';

let current: Snapshot;
const send = okSend();
const refresh = vi.fn(() => Promise.resolve('running' as const));
vi.mock('./graph/Scene3D', () => ({ default: () => null }));
vi.mock('./hooks/useConsoleStream', () => ({
  useConsoleStream: () => ({ snapshot: current, connected: true, token: 't', send, refresh }),
}));

const item = (itemId: string, more = {}) => ({
  itemId,
  title: `Sample ${itemId}`,
  question: `Keep ${itemId}?`,
  options: [{ id: 'now', label: 'Do it now', recommended: true }],
  ...more,
});

beforeEach(() => {
  refresh.mockClear();
  stubLayout();
  stubWebGL();
  vi.stubGlobal('CSS', { escape: (text: string) => text }); // jsdom has none
  sessionStorage.clear();
  current = snapshot({
    nodes: [
      node('hub', 'hub', null, { label: 'Jarvis' }),
      node('p', 'product', 'hub', { label: 'Orchard' }),
      node('t', 'ticket', 'p', { label: 'Label crates', ticketKey: 'EX-1' }),
      node('r', 'repo', 't', { label: 'web-stand' }),
      node('old', 'sessions', 'hub', { label: 'Sessions to close' }),
      node('close:1', 'session', 'old', { label: 'Old one', status: 'waiting' }),
    ],
    closing: [
      {
        id: '1',
        title: 'Old one',
        closed: false,
        state: 'open',
        items: [item('A', { decision: { choice: 'drop', at: 1 } }), item('B')],
      },
    ],
  });
});
afterEach(() => vi.restoreAllMocks());

const click = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const middle = () => document.querySelector('.jg-trail [aria-current="location"]')?.textContent;
const panel = () => document.querySelector('.side-panel');
/** A page this wide, with a panel this wide in it. */
const widths = (page: number, side: number) => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(page);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(side);
};

it('one click centres a ticket, opens its panel and lays its ring out beside it', async () => {
  widths(1440, 420);
  render(<App />);
  click(/^Label crates/);
  expect(middle()).toBe('Label crates');
  expect(panel()?.textContent).toContain('Label crates');
  expect(document.querySelector('[data-node="r"]')?.className).toContain('jg-labelled');
  const map = screen.getByRole('region', { name: /^Work map/ });
  await waitFor(() => expect([map.style.paddingLeft, map.style.paddingRight].sort()).toEqual(['0px', '420px']));
});

it('one click on a session goes straight to its first open decision', () => {
  render(<App />);
  click(/^Old one/);
  expect(middle()).toBe('Old one');
  expect(panel()?.textContent).toContain('Keep B?');
  expect(send).not.toHaveBeenCalled();
});

it('on a phone the panel lies over the map, and closing it shows the node in the middle', async () => {
  widths(390, 390);
  render(<App />);
  click(/^Label crates/);
  expect(panel()).not.toBeNull();
  expect(screen.getByRole('region', { name: /^Work map/ }).style.paddingRight).toBe('0px');
  fireEvent.click(screen.getByRole('button', { name: /^Close/ }));
  await waitFor(() => expect(panel()).toBeNull());
  expect(middle()).toBe('Label crates');
});

it('opening something from the board checks it once, and keeps its panel when it has closed', async () => {
  const [hub, ...rest] = current.nodes;
  if (!hub) throw new Error('no hub');
  const item = node('i', 'item', 'hub', { label: 'Order twine', itemId: 'S1.1', fromBoard: true });
  const boardAt = new Date().toISOString();
  current = { ...current, boardAt, refresh: { running: true }, nodes: [hub, item, ...rest] };
  const { rerender } = render(<App />);
  click(/^Label crates/);
  expect(refresh).not.toHaveBeenCalled(); // not from the board
  click(/^Order twine/);
  expect(panel()?.textContent).toContain('Checking for changes…');
  expect(refresh).toHaveBeenCalledOnce();

  // Its new title comes in place, and does not ask again.
  const nodes = [hub, { ...item, label: 'Order more twine' }, ...rest];
  current = { ...current, refresh: { running: false }, nodes };
  rerender(<App />);
  expect(panel()?.querySelector('h2')?.textContent).toBe('Order more twine');
  expect(panel()?.textContent).toContain('Checked just now');
  expect(refresh).toHaveBeenCalledOnce();
  expect(panel()?.querySelector('fieldset')?.disabled).toBe(false);

  const note = panel()?.querySelector('textarea');
  if (note) fireEvent.change(note, { target: { value: 'half a thought' } });
  current = { ...current, nodes: [hub, ...rest] };
  rerender(<App />);
  expect(panel()?.textContent).toContain('This item is no longer open.');
  expect(panel()?.querySelector('fieldset')?.disabled).toBe(true);
  if (note) expect(panel()?.querySelector('textarea')?.value).toBe('half a thought');
  fireEvent.click(screen.getByRole('button', { name: /^Close/ }));
  await waitFor(() => expect(panel()).toBeNull());
});
