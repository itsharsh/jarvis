import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { PreparedItem } from '../../../shared/types';
import { ItemPanel } from './ItemPanel';
import { dispatch } from './store';
import { failOnceSend, heldSend, node, okSend, snapshot } from './testKit';

const prepared: PreparedItem = {
  itemId: 'IT-1',
  questions: [
    {
      question: 'Which way?',
      context: 'Two routes are open.',
      options: [
        { id: 'a', label: 'Route A', recommended: true },
        { id: 'b', label: 'Route B', detail: 'Slower' },
      ],
    },
  ],
};

const box = () => screen.getByRole('textbox');
const bare = snapshot();
const asked = snapshot({ prepared: [prepared] });

describe('ItemPanel', () => {
  it('says why it matters in full, with its due date and a way to the ticket', async () => {
    const onSelect = vi.fn();
    const item = node({ meta: { rank: 1, why: 'The sample key expires', due: '2020-01-01', ticket: 'EX-1' } });
    const ticket = node({ id: 't1', kind: 'ticket', ticketKey: 'EX-1', status: 'none' });
    render(
      <ItemPanel node={item} snapshot={snapshot({ nodes: [item, ticket] })} send={okSend()} onSelect={onSelect} />,
    );
    for (const text of ['Overdue', 'The sample key expires', '2020-01-01']) expect(screen.getByText(text)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'EX-1' }));
    expect(onSelect).toHaveBeenCalledWith('t1');
  });

  it('shows the facts and marks the recommended option without picking it', () => {
    const item = node({ meta: { prio: 'P1', mins: 15, waiting: 'A reviewer' } });
    render(<ItemPanel node={item} snapshot={asked} send={okSend()} />);
    for (const text of ['P1', '15 min', 'A reviewer is waiting', 'Which way?', 'Recommended', 'Slower']) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    for (const radio of screen.getAllByRole<HTMLInputElement>('radio')) expect(radio.checked).toBe(false);
  });

  it('says when nothing is prepared and sends a note as a message', async () => {
    const send = okSend();
    render(<ItemPanel node={node()} snapshot={bare} send={send} />);
    expect(screen.getByText(/Nothing is prepared/)).toBeTruthy();
    await userEvent.type(box(), 'hello{Enter}');
    expect(send).toHaveBeenCalledWith({ type: 'message', itemId: 'IT-1', text: 'hello' });
  });

  it('sends a decision and shows progress without claiming it is done', async () => {
    const { send, finish } = heldSend();
    render(<ItemPanel node={node()} snapshot={asked} send={send} />);
    await userEvent.click(screen.getByRole('radio', { name: /Route B/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Send answer' }));
    expect(send).toHaveBeenCalledWith({ type: 'decision', itemId: 'IT-1', optionId: 'b' });
    expect(screen.getByText('Sending to Jarvis…')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send answer' }).disabled).toBe(true);
    await act(async () => finish());
    screen.getByText('Answer sent: Route B');
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send answer' })).toBeNull();
  });

  it('sends once on a double click to a question without an id, and lets the answer be changed', async () => {
    const send = okSend();
    render(<ItemPanel node={node()} snapshot={asked} send={send} />);
    await userEvent.click(screen.getByRole('radio', { name: /Route B/ }));
    await userEvent.dblClick(screen.getByRole('button', { name: 'Send answer' }));
    expect(send).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Change answer' }));
    await userEvent.click(screen.getByRole('radio', { name: /Route A/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Send answer' }));
    screen.getByText('Answer sent: Route A');
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('sends once when two clicks land before the button can disable', async () => {
    const { send, finish } = heldSend();
    render(<ItemPanel node={node()} snapshot={asked} send={send} />);
    await userEvent.click(screen.getByRole('radio', { name: /Route B/ }));
    const button = screen.getByRole('button', { name: 'Send answer' });
    act(() => {
      button.click();
      button.click();
    });
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => finish());
  });

  it('shows an answer the server already has, as after a reload', () => {
    const question = { question: 'Which way?', options: [{ id: 'b', label: 'Route B' }] };
    const answer = { at: '2020-01-01T10:00:00Z', optionId: 'b' };
    const answered = snapshot({ prepared: [{ ...prepared, questions: [{ ...question, answer }] }] });
    render(<ItemPanel node={node()} snapshot={answered} send={okSend()} />);
    screen.getByText('Answer sent: Route B');
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('keeps the text on failure and sends it again on Retry', async () => {
    const send = failOnceSend();
    render(<ItemPanel node={node()} snapshot={asked} send={send} />);
    await userEvent.type(box(), 'try me{Enter}');
    expect(screen.getByRole('alert').textContent).toContain('offline');
    expect(box()).toHaveProperty('value', 'try me');
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(send).toHaveBeenCalledTimes(2);
    screen.getByText('Answer sent: try me');
  });

  it('keeps drafts across live updates and switching items', async () => {
    const send = okSend();
    const view = render(<ItemPanel key="1" node={node()} snapshot={bare} send={send} />);
    await userEvent.type(box(), 'half a thought');
    view.rerender(<ItemPanel key="1" node={node({ label: 'Renamed' })} snapshot={bare} send={send} />);
    expect(box()).toHaveProperty('value', 'half a thought');
    view.rerender(<ItemPanel key="2" node={node({ id: 'n2', itemId: 'IT-2' })} snapshot={bare} send={send} />);
    expect(box()).toHaveProperty('value', '');
    view.rerender(<ItemPanel key="1" node={node()} snapshot={bare} send={send} />);
    expect(box()).toHaveProperty('value', 'half a thought');
    expect(send).not.toHaveBeenCalled();
  });

  it('asks to confirm before marking as done; Escape backs out', async () => {
    const send = okSend();
    render(<ItemPanel node={node()} snapshot={bare} send={send} />);
    await userEvent.click(screen.getByRole('button', { name: 'Mark as done' }));
    expect(document.activeElement?.textContent).toBe('Cancel');
    await userEvent.keyboard('{Escape}');
    expect(document.activeElement?.textContent).toBe('Mark as done');
    expect(send).not.toHaveBeenCalled();
    await userEvent.keyboard('{Enter}');
    await userEvent.click(screen.getByRole('button', { name: 'Yes, it is done' }));
    expect(send).toHaveBeenCalledWith({ type: 'done', itemId: 'IT-1' });
  });

  it('shows closing instead of the button', () => {
    render(<ItemPanel node={node({ status: 'closing' })} snapshot={bare} send={okSend()} />);
    expect(screen.getByText(/Closing/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mark as done' })).toBeNull();
  });

  it('asks Jarvis to start work', async () => {
    const send = okSend();
    render(<ItemPanel node={node()} snapshot={bare} send={send} />);
    await userEvent.click(screen.getByRole('button', { name: 'Start work' }));
    expect(send).toHaveBeenCalledWith({ type: 'start', itemId: 'IT-1' });
    const again = screen.getByRole('button', { name: 'Ask to start again' });
    expect(again).toHaveProperty('disabled', true); // a double click asks once
  });

  it('can be asked to start again after a minute', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      const message = { type: 'start', itemId: 'IT-1' } as const;
      render(<ItemPanel node={node()} snapshot={bare} send={okSend()} />);
      await act(() => dispatch({ key: 'start:IT-1', message, send: okSend() }));
      const again = screen.getByRole('button', { name: 'Ask to start again' });
      expect(again).toHaveProperty('disabled', true);
      act(() => vi.advanceTimersByTime(60_000));
      expect(again).toHaveProperty('disabled', false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says why an item cannot be started while its ticket is over the limit', () => {
    const blocked = 'The ticket limit is reached: about $25.10 of $25.';
    render(<ItemPanel node={node({ meta: { ticketBlocked: blocked } })} snapshot={bare} send={okSend()} />);
    expect(screen.getByText(blocked)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Start work' })).toHaveProperty('disabled', true);
  });

  it('lets a prepared draft be edited, and sends it only from its button', async () => {
    const send = okSend();
    const shot = snapshot({
      prepared: [{ itemId: 'IT-1', action: 'Post in the team chat', draft: 'Ship on Friday.', draftId: 'd1' }],
    });
    render(<ItemPanel node={node()} snapshot={shot} send={send} />);
    const draft = screen.getByRole('textbox', { name: 'Draft text' });
    expect(draft).toHaveProperty('value', 'Ship on Friday.');
    await userEvent.type(draft, '{Enter}Thanks.');
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByText('Post in the team chat')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Approve this action and text' }));
    const approval = { type: 'approve', itemId: 'IT-1', action: 'Post in the team chat' } as const;
    expect(send).toHaveBeenCalledWith({ ...approval, draftId: 'd1', text: 'Ship on Friday.\nThanks.' });
  });

  it('counts an approval as given as soon as it is stored, with no news from the server', async () => {
    const send = okSend();
    const shot = snapshot({ prepared: [{ itemId: 'IT-1', action: 'Post it', draft: 'One' }] });
    render(<ItemPanel node={node()} snapshot={shot} send={send} />);
    const button = screen.getByRole('button', { name: 'Approve this action and text' });
    await userEvent.dblClick(button);
    expect(send).toHaveBeenCalledTimes(1);
    expect(button).toHaveProperty('disabled', true);
    expect(screen.getByText(/You approved this at/)).toBeTruthy();
    await userEvent.type(screen.getByRole('textbox', { name: 'Draft text' }), '!');
    expect(button).toHaveProperty('disabled', false);
  });

  it('says that another wording of the draft was approved', () => {
    const approved = [{ at: bare.at, text: 'One, edited', current: true as const }];
    const shot = snapshot({ prepared: [{ itemId: 'IT-1', action: 'Post it', draft: 'One', approved }] });
    render(<ItemPanel node={node()} snapshot={shot} send={okSend()} />);
    expect(screen.getByText(/You approved another wording of this at/)).toBeTruthy();
  });

  it('cannot approve a text longer than an approval can carry, and says so', async () => {
    const shot = snapshot({ prepared: [{ itemId: 'IT-1', action: 'Post it', draft: 'x'.repeat(4001) }] });
    render(<ItemPanel node={node()} snapshot={shot} send={okSend()} />);
    const button = screen.getByRole('button', { name: 'Approve this action and text' });
    expect(button).toHaveProperty('disabled', true);
    expect(screen.getByText(/has 4001 characters.*4000 at most/)).toBeTruthy();
    await userEvent.type(screen.getByRole('textbox', { name: 'Draft text' }), '{Backspace}');
    expect(button).toHaveProperty('disabled', false);
  });

  it('never carries an edited text over to the next draft, nor approves the same thing twice', async () => {
    const draft = { itemId: 'IT-1', action: 'Post it', draft: 'One' };
    const view = render(<ItemPanel node={node()} snapshot={snapshot({ prepared: [draft] })} send={okSend()} />);
    const text = () => screen.getByRole('textbox', { name: 'Draft text' });
    await userEvent.type(text(), ' and more');
    // Given long ago: it is not among the latest messages.
    const next = { ...draft, draft: 'Two', approved: [{ at: bare.at, text: 'Two', current: true as const }] };
    const shot = snapshot({ prepared: [next] });
    view.rerender(<ItemPanel node={node()} snapshot={shot} send={okSend()} />);
    expect(text()).toHaveProperty('value', 'Two');
    expect(screen.getByText(/You approved this at/)).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Approve this action and text' });
    expect(button).toHaveProperty('disabled', true);
    await userEvent.type(text(), '!');
    expect(button).toHaveProperty('disabled', false);
  });

  it('cannot approve a text without knowing what it is for', () => {
    const shot = snapshot({ prepared: [{ itemId: 'IT-1', draft: 'Hello' }] });
    render(<ItemPanel node={node()} snapshot={shot} send={okSend()} />);
    expect(screen.getByText(/has not said what this text is for/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Approve/ })).toHaveProperty('disabled', true);
  });

  it('shows replies and what is still waiting for Jarvis', () => {
    const shot = snapshot({
      nodes: [node()],
      sent: [{ id: 's1', at: '2020-01-01T10:00:00Z', type: 'start', itemId: 'IT-1' }],
      replies: [{ id: 'r1', at: '2020-01-01T09:00:00Z', text: 'Earlier note', itemId: 'IT-1' }],
    });
    render(<ItemPanel node={node()} snapshot={shot} send={okSend()} />);
    expect(screen.getByText('Earlier note')).toBeTruthy();
    expect(screen.getByText(/Waiting for Jarvis: you sent “Start work: Sample item”/)).toBeTruthy();
  });
});
