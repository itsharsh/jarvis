import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BackgroundWork, Snapshot } from '../../shared/types';
import { Header, type HeaderProps } from './Header';
import { node, snapshot } from './panels/testKit';

const spend = { today: 1.5, notCounted: 20, dayLimit: 50, ticketLimit: 25 };
const product = node({ id: 'p', kind: 'product', status: 'none', meta: { count: 7 } });
const failed: BackgroundWork = { id: 'b', kind: 'shell', label: 'Serve the map', status: 'failed' };
const boardAt = () => new Date(Date.now() - 11 * 60_000).toISOString();

const bar = (patch: Partial<Snapshot> = {}, props: Partial<HeaderProps> = {}) => (
  <Header
    snapshot={snapshot({ nodes: [product, node()], spend, boardAt: boardAt(), ...patch })}
    connected
    voice={{ state: 'off' }}
    open={null}
    onConversation={() => {}}
    onHidden={() => {}}
    onNeeds={() => {}}
    onBackground={() => {}}
    refresh={() => Promise.resolve('running')}
    {...props}
  />
);
const icon = (name: RegExp) => screen.getByRole('button', { name });
const tip = () => screen.queryByRole('tooltip')?.textContent ?? null;
/** What can be read without opening anything. */
const visible = () => {
  const copy = document.querySelector('.top')?.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('.sr-only, .logo').forEach((e) => e.remove());
  return copy.textContent;
};
const tap = (element: Element) => {
  fireEvent.pointerEnter(element, { pointerType: 'touch' });
  fireEvent.pointerDown(element, { pointerType: 'touch' });
  fireEvent.pointerLeave(element, { pointerType: 'touch' });
  fireEvent.click(element);
};

afterEach(() => vi.useRealTimers());

describe('the top bar', () => {
  it('writes out only the name and what needs action, and names every icon in full', () => {
    render(bar());
    expect(visible()).toBe('Jarvis1 need you0 working70');
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual([
      '1 need you',
      '7 open. 0 working',
      'Tickets today: about $1.50 of $50, estimate. Not counted: about $20.00. ' +
        'Estimated from token counts at list prices. Only work on tickets counts for the daily limit',
      'Board copied 11 min ago',
      'Voice off',
      'Background 0',
      'Conversation',
    ]);
    expect(document.querySelector('.top [title]')).toBeNull();
  });

  it('opens the list from the count of what needs the user', () => {
    const onNeeds = vi.fn();
    render(bar({}, { onNeeds, open: 'needs' }));
    const count = screen.getByRole('button', { name: '1 need you' });
    expect(count.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(count);
    expect(onNeeds).toHaveBeenCalledOnce();
  });

  it('opens a tooltip on hover, one at a time, and closes it when the mouse leaves', async () => {
    const user = userEvent.setup();
    render(bar());
    expect(tip()).toBeNull();
    await user.hover(icon(/^Voice/));
    expect(tip()).toBe('Voice off');
    await user.hover(icon(/^Tickets today/));
    expect(tip()).toContain('Not counted: about $20.00');
    await user.unhover(icon(/^Tickets today/));
    expect(tip()).toBeNull();
  });

  it('opens it on keyboard focus, and Escape closes only the tooltip', async () => {
    const user = userEvent.setup();
    const behind = vi.fn((event: KeyboardEvent) => event.defaultPrevented);
    render(bar());
    document.addEventListener('keydown', behind);
    await user.tab(); // the count of what needs the user comes first
    await user.tab();
    expect(tip()).toBe('7 open0 working');
    behind.mockClear();
    await user.keyboard('{Escape}');
    expect(tip()).toBeNull();
    expect(behind).toHaveLastReturnedWith(true);
    await user.keyboard('{Escape}');
    expect(behind).toHaveLastReturnedWith(false);
    document.removeEventListener('keydown', behind);
  });

  it('opens it on a tap, and a tap elsewhere closes it', () => {
    render(bar());
    tap(icon(/^Board/));
    expect(tip()).toBe('Board copied 11 min ago');
    fireEvent.pointerDown(document.body, { pointerType: 'touch' });
    expect(tip()).toBeNull();
  });

  it('says what a button does when a finger holds it, without doing it; the next tap does it', () => {
    vi.useFakeTimers();
    const onConversation = vi.fn();
    render(bar({}, { onConversation }));
    const button = icon(/^Conversation/);
    fireEvent.pointerDown(button, { pointerType: 'touch' });
    act(() => vi.advanceTimersByTime(600));
    expect(tip()).toBe('Conversation');
    expect(fireEvent.contextMenu(button)).toBe(false);
    fireEvent.pointerUp(button, { pointerType: 'touch' });
    fireEvent.click(button);
    expect(onConversation).not.toHaveBeenCalled();
    expect(tip()).toBe('Conversation');
    fireEvent.pointerDown(button, { pointerType: 'touch' });
    fireEvent.pointerUp(button, { pointerType: 'touch' });
    fireEvent.click(button);
    act(() => vi.advanceTimersByTime(600));
    expect(onConversation).toHaveBeenCalledOnce();
    expect(tip()).toBeNull();
  });

  it('leaves the buttons their action, with the tooltip as their label', async () => {
    const user = userEvent.setup();
    const onBackground = vi.fn();
    const onConversation = vi.fn();
    render(bar({ background: [failed] }, { onBackground, onConversation, open: 'conversation' }));
    await user.hover(icon(/^Background/));
    expect(tip()).toBe('Background 11 failed');
    await user.click(icon(/^Background/));
    expect(onBackground).toHaveBeenCalledOnce();
    expect(tip()).toBeNull();
    tap(icon(/^Conversation/));
    expect(onConversation).toHaveBeenCalledOnce();
    expect(tip()).toBeNull();
    expect(icon(/^Conversation/).getAttribute('aria-pressed')).toBe('true');
  });

  it('shows every problem without a hover, by a mark and in words for a screen reader', () => {
    const blocked = 'The daily limit is reached';
    const refresh = { running: false, error: 'it ended with code 1' };
    render(
      bar(
        { problems: ['board.json'], boardStale: true, refresh, spend: { ...spend, blocked }, background: [failed] },
        { connected: false, voice: { state: 'unavailable', reason: 'No speech here' } },
      ),
    );
    expect(visible()).toContain('Not connected');
    const marked = [
      /^Could not read: board.json/,
      /^Tickets today.*The daily limit is reached/,
      /^Board copied 11 min ago, last check failed.*code 1/,
      /^Voice unavailable. No speech here/,
      /^Background 1. 1 failed/,
    ];
    for (const name of marked) {
      expect(icon(name).dataset.tone).toBe('failed');
      expect(icon(name).querySelector('.bar-icon__mark')?.textContent).toMatch(/!/);
    }
    const said = screen.getAllByRole('status').map((s) => s.textContent);
    for (const words of ['Not connected', 'Could not read: board.json', blocked, 'last check failed', '1 failed'])
      expect(said.join()).toContain(words);
  });

  it('has the mark before the name, which only turns while something works', () => {
    const { rerender } = render(bar());
    const logo = screen.getByRole('heading', { name: 'Jarvis' }).querySelector<HTMLElement>('.logo');
    expect(logo?.getAttribute('aria-hidden')).toBe('true');
    expect(logo?.querySelector('svg circle')).toBeTruthy();
    expect(logo?.dataset.live).toBeUndefined();
    rerender(bar({ nodes: [node({ id: 'a', kind: 'agent', status: 'live' })] }));
    expect(logo?.dataset.live).toBe('true');
  });

  it('marks nothing while all is well', () => {
    render(bar({ refresh: { running: false } }));
    expect(document.querySelector('.bar-icon__mark')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Try again/ })).toBeNull();
  });

  it('tries again from the bar, and shows the answer in the tooltip', async () => {
    const user = userEvent.setup();
    const refresh = vi.fn(() => Promise.resolve('wait' as const));
    const stale = { boardStale: true, refresh: { running: false } };
    const { rerender } = render(bar(stale, { refresh }));
    await user.click(icon(/^Try again/));
    expect(refresh).toHaveBeenCalledOnce();
    expect(tip()).toContain('It ran less than a minute ago');
    rerender(bar({ ...stale, refresh: { running: true } }, { refresh }));
    await user.click(icon(/^Checking…/));
    expect(refresh).toHaveBeenCalledOnce();
    expect(icon(/^Checking…/).getAttribute('aria-disabled')).toBe('true');
  });

  it('forgets the tooltip of an icon that goes away, so Escape is free and it does not come back', async () => {
    const user = userEvent.setup();
    const stale = { boardStale: true, refresh: { running: false } };
    const { rerender } = render(bar(stale));
    await user.click(icon(/^Try again/));
    expect(tip()).toContain('Try again');
    rerender(bar());
    expect(fireEvent.keyDown(document.body, { key: 'Escape' })).toBe(true);
    rerender(bar(stale));
    expect(tip()).toBeNull();
  });
});
