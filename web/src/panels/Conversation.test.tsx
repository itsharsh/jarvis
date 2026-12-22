import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Conversation } from './Conversation';
import { failOnceSend, heldSend, okSend, snapshot } from './testKit';

const at = '2020-01-01T10:00:00Z';
const shot = snapshot({
  sent: [{ id: 's0', at, type: 'message', text: 'earlier question' }],
  replies: [{ id: 'r1', at: '2020-01-01T10:01:00Z', text: '<img src=x> noted' }],
  problems: ['The board could not be read.'],
});
// Elements are found by selector: a role query styles the whole document and takes seconds on a busy machine.
const box = () => document.querySelector('textarea') as HTMLTextAreaElement;
const lines = () => [...document.querySelectorAll('li')].map((li) => li.textContent);
const close = () => {};

describe('Conversation', () => {
  it('shows stored messages, replies as text, problems, and what is being sent', async () => {
    const { send, finish } = heldSend();
    render(<Conversation snapshot={shot} send={send} onClose={close} />);
    expect(screen.getByText('The board could not be read.')).toBeTruthy();
    await userEvent.type(box(), 'hi{Enter}');
    expect(lines()[0]).toContain('earlier questionSent · waiting for Jarvis');
    expect(lines()[1]).toContain('<img src=x> noted');
    expect(lines()[2]).toContain('hiSending…');
    expect(document.querySelector('img')).toBeNull();
    expect(box()).toHaveProperty('value', '');
    await act(async () => finish());
    expect(lines()[2]).toContain('hiSent');
  });

  it('shows a message once when the snapshot has caught up', async () => {
    const send = okSend();
    const view = render(<Conversation snapshot={snapshot()} send={send} onClose={close} />);
    await userEvent.type(box(), 'once{Enter}');
    const stored = snapshot({ sent: [{ id: 'stored-1', at, type: 'message', text: 'once' }] });
    view.rerender(<Conversation snapshot={stored} send={send} onClose={close} />);
    expect(lines()).toHaveLength(1);
  });

  it('marks a failed message and retries it', async () => {
    const send = failOnceSend();
    render(<Conversation snapshot={snapshot()} send={send} onClose={close} />);
    await userEvent.type(box(), 'again{Enter}');
    expect(screen.getByText(/Failed: offline/)).toBeTruthy();
    await userEvent.click(screen.getByText('Retry', { selector: 'button' }));
    expect(screen.getByText('Sent')).toBeTruthy();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('keeps an unsent draft when closed, reopened or reloaded, and ignores an empty Enter', async () => {
    const send = okSend();
    const first = render(<Conversation snapshot={snapshot()} send={send} onClose={close} />);
    await userEvent.type(box(), '{Enter}later');
    first.unmount();
    expect(sessionStorage.getItem('jarvis.drafts')).toContain('later');
    render(<Conversation snapshot={snapshot()} send={send} onClose={close} />);
    expect(box().value).toContain('later');
    expect(send).not.toHaveBeenCalled();
  });
});
