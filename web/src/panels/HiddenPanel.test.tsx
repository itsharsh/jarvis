import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Header } from '../Header';
import { HiddenPanel } from './HiddenPanel';
import { node, snapshot } from './testKit';

const hidden = [
  { key: 'DEMO-1', title: 'Paint the shed', status: 'Backlog', url: 'https://example.com/DEMO-1' },
  { key: 'DEMO-2', title: 'Oil the gate', status: 'Approved' },
];

describe('tickets left off the map', () => {
  it('lists each with its status, linking https only', () => {
    render(<HiddenPanel tickets={hidden} onClose={() => {}} />);
    const rows = within(screen.getByRole('list', { name: 'Tickets not in this sprint' })).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual(['Paint the shedDEMO-1 · Backlog', 'Oil the gateDEMO-2 · Approved']);
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });

  it('are one entry in the top bar, apart from the open count', () => {
    const onHidden = vi.fn();
    const product = node({ id: 'p', kind: 'product', meta: { count: 2 } });
    const quick = node({ id: 'quick', kind: 'unblocks', meta: { count: 1 } });
    const props = {
      connected: true,
      voice: { state: 'off' as const },
      open: null,
      onConversation() {},
      onBackground() {},
      onHidden,
      onNeeds() {},
      refresh: () => Promise.resolve('fresh' as const),
    };
    const { rerender } = render(<Header {...props} snapshot={snapshot({ nodes: [product, quick], hidden })} />);
    expect(screen.getByRole('button', { name: /^3 open/ })).toBeTruthy();
    screen.getByRole('button', { name: '2 not in this sprint' }).click();
    expect(onHidden).toHaveBeenCalledOnce();
    rerender(<Header {...props} snapshot={snapshot()} />);
    expect(screen.queryByRole('button', { name: /sprint/ })).toBeNull();
  });
});
