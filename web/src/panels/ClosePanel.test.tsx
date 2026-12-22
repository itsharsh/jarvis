// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { ClosingItem, ClosingSession } from '../../../shared/types';
import { ClosePanel, queue } from './ClosePanel';
import { node, okSend, snapshot } from './testKit';

afterEach(cleanup);

const item = (itemId: string, more: Partial<ClosingItem> = {}): ClosingItem => ({
  itemId,
  title: `Sample ${itemId}`,
  question: `Keep ${itemId}?`,
  options: [{ id: 'now', label: 'Do it now', recommended: true }],
  ...more,
});
const session = node({ id: 'close:1', kind: 'session', label: 'Old one' });
const panel = (items: ClosingItem[], more: Partial<ClosingSession> = {}, send = okSend()) => {
  const view = (list: ClosingItem[], extra = more) => (
    <ClosePanel
      node={session}
      send={send}
      snapshot={snapshot({
        closing: [{ id: '1', title: 'Old one', closed: false, state: 'open', items: list, ...extra }],
      })}
    />
  );
  const { rerender } = render(view(items));
  return {
    send,
    update: (list: ClosingItem[], extra?: Partial<ClosingSession>) => rerender(view(list, extra)),
    user: userEvent.setup(),
  };
};
const decided = { choice: 'drop' as const, at: 1 };

describe('ClosePanel', () => {
  it('shows a published text as settled, with no way to change it', async () => {
    const decision = { choice: 'option' as const, optionId: 'publish', approved: true as const, note: 'Hi', at: 1 };
    const { user } = panel([item('A', { decision }), item('B')]);
    await user.click(screen.getByRole('button', { name: 'Back' }));
    screen.getByText('You decided: Publish this text · Hi');
    expect(screen.queryByRole('radio')).toBeNull();
    cleanup();
    panel([item('A', { decision })]);
    screen.getByText('Publish this text · Hi');
    expect(screen.queryByRole('button', { name: /^Change/ })).toBeNull();
  });

  it('opens on the first undecided item and sends the choice with its note', async () => {
    const { send, update, user } = panel([
      item('A', { decision: decided }),
      item('B', { action: 'post it' }),
      item('C'),
    ]);
    screen.getByText('2 of 3');
    screen.getByText('Recommended');
    screen.getByText('This will need your approval');
    await user.click(screen.getByRole('radio', { name: /Do it now/ }));
    await user.type(screen.getByRole('textbox'), 'today');
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(send).toHaveBeenCalledWith({ type: 'decision', itemId: 'B', optionId: 'now', text: 'today' });
    update([item('A', { decision: decided }), item('B', { decision: decided }), item('C')]);
    screen.getByText('3 of 3');
    expect(document.activeElement?.textContent).toBe('Sample C');
  });

  it('skips to the next, comes back at the end, and goes back to change an answer', async () => {
    const { send, user } = panel([item('A'), item('B', { question: undefined, options: undefined })]);
    expect(screen.getByRole('button', { name: 'Save and continue' })).toHaveProperty('disabled', true);
    await user.click(screen.getByRole('button', { name: 'Skip for now' }));
    screen.getByText('Question being prepared');
    await user.click(screen.getByRole('button', { name: 'Back' }));
    screen.getByText('Keep A?');
    await user.click(screen.getByRole('radio', { name: /Move to a ticket/ }));
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(send).toHaveBeenCalledWith({ type: 'move', itemId: 'A' });
    expect(queue([item('A'), item('B')], ['A']).map((i) => i.itemId)).toEqual(['B', 'A']);
  });

  it('asks each question about an item in turn, and lists each answer', async () => {
    const parts = [item('A', { questionId: 'q1' }), item('A', { questionId: 'q2', question: 'Who?', options: [] })];
    const { send, update, user } = panel(parts);
    screen.getByText('Question 1 of 2 about this');
    await user.click(screen.getByRole('radio', { name: /Do it now/ }));
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(send).toHaveBeenLastCalledWith({ type: 'decision', itemId: 'A', optionId: 'now', questionId: 'q1' });
    const now = { choice: 'option' as const, optionId: 'now', at: 1 };
    const first = item('A', { questionId: 'q1', decision: now });
    update([first, item('A', { questionId: 'q2', question: 'Who?', options: [] })]);
    screen.getByText('Who?');
    expect(screen.queryByText('All decided')).toBeNull();
    await user.type(screen.getByRole('textbox', { name: 'Your answer or note' }), 'Me');
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(send).toHaveBeenLastCalledWith({ type: 'decision', itemId: 'A', text: 'Me', questionId: 'q2' });
    const me = { choice: 'option' as const, note: 'Me', at: 2 };
    update([first, item('A', { questionId: 'q2', question: 'Who?', options: [], decision: me })]);
    screen.getByText('All decided');
    screen.getByRole('button', { name: 'Change Sample A: Who?' });
  });

  it('opens on the summary when nothing is left, and locks what is already done', async () => {
    const { user } = panel([item('A', { decision: decided }), item('B', { decision: { ...decided, result: 'gone' } })]);
    screen.getByText('All decided');
    expect(screen.queryByRole('button', { name: 'Change Sample B' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Change Sample A' }));
    screen.getByText('Keep A?');
    expect(screen.getByRole('radio', { name: 'Drop it' })).toHaveProperty('checked', true);
  });

  it('asks for the check once, then closes with one click', async () => {
    const done = [item('A', { decision: decided })];
    const { send, update, user } = panel(done, { state: 'checking', review: true });
    screen.getByText('Checking for uncommitted or unpushed work');
    expect(screen.queryByRole('button', { name: 'Close session' })).toBeNull();
    update(done, { state: 'checking', review: true });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ type: 'review', sessionId: '1' });
    update(done, { state: 'ready', check: { ok: true, notes: [] } });
    screen.getByText('Check passed: no uncommitted or unpushed work');
    await user.click(screen.getByRole('button', { name: 'Close session' }));
    expect(send).toHaveBeenLastCalledWith({ type: 'close', sessionId: '1' });
    expect(screen.queryByRole('button', { name: /delete/i })).toBeNull();
    update(done, { closed: true });
    screen.getByText('Session closed. It has left the map.');
  });

  it('needs "close anyway" ticked when the check found something', async () => {
    const check = { ok: false, notes: ['One file is not committed'] };
    const { send, user } = panel([item('A', { decision: decided })], { state: 'ready', check });
    screen.getByText('One file is not committed');
    const close = screen.getByRole('button', { name: 'Close session' });
    expect(close).toHaveProperty('disabled', true);
    await user.click(screen.getByRole('checkbox', { name: /Close anyway/ }));
    await user.click(close);
    expect(send).toHaveBeenCalledWith({ type: 'close', sessionId: '1', anyway: true });
  });
});
