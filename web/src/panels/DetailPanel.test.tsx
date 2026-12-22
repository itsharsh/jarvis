import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { fixture } from '../fixtures/snapshot';
import { DetailPanel } from './DetailPanel';
import { okSend } from './testKit';

const open = (id: string, onSelect = vi.fn()) => {
  const node = fixture.nodes.find((n) => n.id === id);
  if (!node) throw new Error(`no node ${id}`);
  return render(
    <DetailPanel
      node={node}
      snapshot={fixture}
      send={okSend()}
      refresh={() => Promise.resolve('fresh')}
      onSelect={onSelect}
      onClose={() => {}}
    />,
  );
};

// Elements are found by selector: a role query styles the whole document and takes seconds on a busy machine.
describe('DetailPanel', () => {
  it('opens a panel for each kind of node in the sample data', () => {
    for (const node of new Map(fixture.nodes.map((n) => [n.kind, n])).values()) {
      const view = open(node.id);
      expect(view.container.querySelector('h2')?.textContent).toBe(node.label);
      view.unmount();
    }
  });

  it('lists the finished work of a group', () => {
    const group = fixture.nodes.find((n) => n.kind === 'group');
    open(group?.id ?? '');
    expect(document.querySelectorAll('li')).toHaveLength(group?.finished?.length ?? -1);
    expect(screen.getByText('Finished job 3')).toBeTruthy();
  });

  it('lets a node without its own panel be explored from the keyboard', async () => {
    const onSelect = vi.fn();
    open('p:Harbour', onSelect);
    screen.getByText('Moorings', { selector: 'button, button *' }).closest('button')?.focus();
    await userEvent.keyboard('{Enter}');
    expect(onSelect).toHaveBeenCalledWith('v:Harbour/Moorings');
  });
});
