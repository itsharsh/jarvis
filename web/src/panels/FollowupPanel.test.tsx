import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { TreeNode } from '../../../shared/types';
import { marks } from '../graph/importance';
import { FollowupPanel } from './FollowupPanel';
import { node, okSend, snapshot } from './testKit';

afterEach(cleanup);

const followup = (patch: Partial<TreeNode> = {}): TreeNode =>
  node({
    id: 'f:F1',
    kind: 'followup',
    itemId: 'F1',
    status: 'idle',
    url: 'https://example.com/pull/1',
    meta: {
      ticket: 'EX-1',
      remind: true,
      followup: {
        type: 'approval',
        waitingFor: 'Team Lantern',
        since: '2027-01-08T12:00:00Z',
        age: '5 days',
        about: 'One approval is needed.',
        nudge: 'Could someone look?',
      },
    },
    ...patch,
  });
const ticket = node({ id: 't1', kind: 'ticket', ticketKey: 'EX-1' });

function show(target = followup(), send = okSend(), onSelect = vi.fn()) {
  render(<FollowupPanel node={target} snapshot={snapshot({ nodes: [ticket] })} send={send} onSelect={onSelect} />);
  return { send, onSelect };
}

it('says what is waited for, from whom, since when, and links out', () => {
  const { onSelect } = show();
  for (const text of ['One approval is needed.', 'Team Lantern', 'Reminder due', 'Not known'])
    expect(screen.getByText(text)).toBeTruthy();
  expect(screen.getByText(/5 days/)).toBeTruthy();
  expect(screen.getByRole('link', { name: /Open the pull request/ }).getAttribute('href')).toBe(
    'https://example.com/pull/1',
  );
  fireEvent.click(screen.getByRole('button', { name: /EX-1/ }));
  expect(onSelect).toHaveBeenCalledWith('t1');
});

it('copies the reminder and sends nothing', async () => {
  const writeText = vi.fn(() => Promise.resolve());
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  const { send } = show();
  fireEvent.click(screen.getByRole('button', { name: 'Copy reminder' }));
  expect(await screen.findByText('Copied for you to send. Nothing was sent.')).toBeTruthy();
  expect(writeText).toHaveBeenCalledWith('Could someone look?');
  expect(send).not.toHaveBeenCalled();
});

it('says so when the copy fails', async () => {
  const writeText = vi.fn(() => Promise.reject(new Error('denied')));
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Copy reminder' }));
  expect(await screen.findByText(/Could not copy/)).toBeTruthy();
});

it('tells Jarvis once that the owner stopped waiting', async () => {
  const { send } = show();
  fireEvent.click(screen.getByRole('button', { name: 'Got it, no longer waiting' }));
  const yes = screen.getByRole('button', { name: 'Yes, stop waiting' });
  fireEvent.click(yes);
  fireEvent.click(yes);
  expect(await screen.findByText(/Sent to Jarvis/)).toBeTruthy();
  expect(send.mock.calls).toEqual([[{ type: 'done', itemId: 'F1' }]]);
});

it('ranks only a reminder that is due', () => {
  const due = followup();
  const fresh = followup({ id: 'f:F2', itemId: 'F2', meta: { followup: due.meta?.followup } });
  const ranked = marks([due, fresh], '2027-01-13');
  expect(ranked.get(due.id)?.reason).toBe('Reminder due');
  expect(ranked.has(fresh.id)).toBe(false);
});
