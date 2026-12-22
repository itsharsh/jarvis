import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TicketPanel } from './TicketPanel';
import { failOnceSend, node, okSend, snapshot } from './testKit';

const ticket = node({
  id: 't1',
  kind: 'ticket',
  label: 'Faster <b>report</b>',
  ticketKey: 'DEMO-7',
  url: 'https://example.com/DEMO-7',
  meta: { ticketStatus: 'In progress', related: ['b1'] },
});
const repo = node({
  id: 'r1',
  kind: 'repo',
  parentId: 't1',
  label: 'sample-repo',
  meta: { mrStatus: 'draft', mrUrl: 'javascript:alert(1)' },
});
const shot = snapshot({
  nodes: [ticket, repo, node({ parentId: 't1' }), node({ id: 'b1', parentId: 'board', label: 'Board item' })],
});

describe('TicketPanel', () => {
  it('shows status, repositories and items, linking https only', async () => {
    const onSelect = vi.fn();
    render(<TicketPanel node={ticket} snapshot={shot} send={okSend()} onSelect={onSelect} />);
    expect(screen.getByText('In progress')).toBeTruthy();
    expect(screen.getByText('Faster <b>report</b>')).toBeTruthy();
    expect(screen.getByText(/PR: draft/)).toBeTruthy();
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute('rel')).toBe('noreferrer');
    screen.getByRole('button', { name: 'Sample item' }).focus();
    await userEvent.keyboard('{Enter}');
    expect(onSelect).toHaveBeenCalledWith('n1');
    await userEvent.click(screen.getByRole('button', { name: 'Board item' }));
    expect(onSelect).toHaveBeenLastCalledWith('b1');
  });

  it('starts work, and offers Retry when that fails', async () => {
    const send = failOnceSend();
    render(<TicketPanel node={ticket} snapshot={shot} send={send} onSelect={() => {}} />);
    await userEvent.click(screen.getByRole('button', { name: 'Start work' }));
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(send).toHaveBeenLastCalledWith({ type: 'start', ticketKey: 'DEMO-7' });
    expect(screen.getByText(/Sent to Jarvis\./)).toBeTruthy();
  });

  it('shows the replies to every message about this ticket, and what still waits', () => {
    const at = '2020-01-01T10:00:00Z';
    const start = { type: 'start', ticketKey: 'DEMO-7', at } as const;
    const talk = snapshot({
      nodes: [ticket],
      sent: [
        { ...start, id: 's1' },
        { ...start, id: 's2', ticketKey: 'DEMO-8' },
        { ...start, id: 's3' },
      ],
      replies: [
        { id: 'r1', at, text: 'Which report first?', inReplyTo: 's1' },
        { id: 'r2', at, text: 'About the other ticket', inReplyTo: 's2' },
      ],
    });
    render(<TicketPanel node={ticket} snapshot={talk} send={okSend()} onSelect={() => {}} />);
    expect(screen.getByText('Which report first?')).toBeTruthy();
    expect(screen.queryByText('About the other ticket')).toBeNull();
    expect(screen.getByText(/Waiting for Jarvis/)).toBeTruthy();
  });

  it('asks each question on its own, and shows what was answered', async () => {
    const questions = [
      { id: 'size', question: 'How big?', options: [{ id: 's', label: 'Small' }] },
      { id: 'when', question: 'When?' },
    ];
    const asked = snapshot({ nodes: [ticket], prepared: [{ itemId: 'DEMO-7', questions }] });
    const send = okSend();
    const view = render(<TicketPanel node={ticket} snapshot={asked} send={send} onSelect={() => {}} />);
    const form = (question: string) => within(screen.getByText(question).closest('.section') as HTMLElement);
    expect(screen.getAllByRole('textbox')).toHaveLength(2);
    await userEvent.type(form('When?').getByRole('textbox'), 'Friday{Enter}');
    expect(send).toHaveBeenLastCalledWith({
      type: 'decision',
      ticketKey: 'DEMO-7',
      questionId: 'when',
      text: 'Friday',
    });
    await userEvent.click(screen.getByRole('radio', { name: 'Small' }));
    await userEvent.click(form('How big?').getByRole('button', { name: 'Send answer' }));
    const size = { type: 'decision', ticketKey: 'DEMO-7', questionId: 'size', optionId: 's' } as const;
    expect(send).toHaveBeenLastCalledWith(size);

    const at = asked.at;
    const answered = {
      ...asked,
      sent: [
        { ...size, id: '1', at },
        { ...size, id: '2', at, questionId: 'when' },
      ],
    };
    view.rerender(<TicketPanel node={ticket} snapshot={answered} send={send} onSelect={() => {}} />);
    expect(screen.getByText(/Answer sent: Small/)).toBeTruthy();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Note to Jarvis' })).toBeTruthy();
    await userEvent.click(form('How big?').getByRole('button', { name: 'Change answer' }));
    expect(screen.getByRole('radio', { name: 'Small' })).toBeTruthy();
  });

  it('approves an action that has no text, naming the ticket', async () => {
    const send = okSend();
    const shown = snapshot({ prepared: [{ itemId: 'DEMO-7', action: 'Mark the request ready for review' }] });
    render(<TicketPanel node={ticket} snapshot={shown} send={send} onSelect={() => {}} />);
    await userEvent.click(screen.getByRole('button', { name: 'Approve this action' }));
    const action = 'Mark the request ready for review';
    expect(send).toHaveBeenCalledWith({ type: 'approve', ticketKey: 'DEMO-7', action });
  });

  it('shows the estimated spend and refuses to start over a limit', () => {
    const blocked = 'The ticket limit is reached: about $25.10 of $25.';
    const spent = { ...ticket, meta: { spent: 25.1, blocked } };
    render(<TicketPanel node={spent} snapshot={shot} send={okSend()} onSelect={() => {}} />);
    expect(screen.getByText(/About \$25\.10 of \$25, an estimate/)).toBeTruthy();
    expect(screen.getByText(blocked)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Start work' })).toHaveProperty('disabled', true);
  });
});
