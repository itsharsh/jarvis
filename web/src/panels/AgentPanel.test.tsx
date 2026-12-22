import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { AgentPanel } from './AgentPanel';
import { drafts } from './store';
import { failOnceSend, node, okSend, snapshot } from './testKit';

const agent = node({
  id: 'a1',
  kind: 'agent',
  label: 'Helper',
  status: 'live',
  agentId: 'ag-1',
  meta: { step: 'Running tests', model: 'model-x', tokens: 12345 },
});

const shot = snapshot();

describe('AgentPanel', () => {
  it('shows what the agent is doing and messages it with Enter', async () => {
    const send = okSend();
    render(<AgentPanel node={agent} snapshot={shot} send={send} />);
    for (const text of ['Running tests', 'model-x', '12,345']) expect(screen.getByText(text)).toBeTruthy();
    await userEvent.type(screen.getByRole('textbox'), 'one{Shift>}{Enter}{/Shift}two{Enter}');
    expect(send).toHaveBeenCalledWith({ type: 'message', agentId: 'ag-1', text: 'one\ntwo' });
  });

  it('tells Jarvis which agent it is about, and retries', async () => {
    const send = failOnceSend();
    render(<AgentPanel node={agent} snapshot={shot} send={send} />);
    await userEvent.type(screen.getByRole('textbox'), 'check this');
    await userEvent.click(screen.getByRole('button', { name: 'Tell Jarvis' }));
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(send).toHaveBeenLastCalledWith({ type: 'message', text: 'About Helper: check this' });
    expect(screen.getByRole('textbox')).toHaveProperty('value', '');
  });

  it('cannot message an agent without an id', () => {
    render(<AgentPanel node={{ ...agent, agentId: undefined }} snapshot={shot} send={okSend()} />);
    expect(screen.queryByRole('button', { name: 'Message this agent' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Tell Jarvis' })).toBeTruthy();
  });

  it('shows the mic beside the box; dictated text is added and never sent', async () => {
    const send = okSend();
    render(<AgentPanel node={agent} snapshot={shot} send={send} mic={<button type="button">Dictate</button>} />);
    expect(screen.getByRole('button', { name: 'Dictate' })).toBeTruthy();
    await userEvent.type(screen.getByRole('textbox'), 'typed');
    act(() => drafts.append(drafts.activeKey() ?? '', 'spoken'));
    expect(screen.getByRole('textbox')).toHaveProperty('value', 'typed spoken');
    expect(send).not.toHaveBeenCalled();
  });
});
