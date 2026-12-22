import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dayMap, node } from './fixtures';
import { Graph, type GraphProps } from './Graph';
import { Trail } from './Trail';
import { describe as levels } from './scene';
import { toTree } from './model';
import { stubLayout, stubWebGL } from './jsdomLayout';

vi.mock('./Scene3D', () => ({ default: () => null }));

beforeEach(() => {
  stubLayout();
  stubWebGL();
});

const nodes = [
  node('hub', 'hub', null, { label: 'Jarvis' }),
  node('p', 'product', 'hub', { label: 'Orchard' }),
  node('t', 'ticket', 'p', {
    label: 'Label crates',
    ticketKey: 'EX-1',
    status: 'closing',
    meta: { ticketStatus: 'In Review' },
  }),
  node('r', 'repo', 't', { label: 'web-stand', meta: { mrStatus: 'draft', related: ['x', 'y'] } }),
  node('i', 'item', 't', { label: 'Ask about labels', status: 'waiting', meta: { mins: 5 } }),
];

function show(props: Partial<GraphProps> = {}) {
  const onSelect = vi.fn();
  const onToggle = vi.fn();
  const all: GraphProps = { nodes, selectedId: null, onSelect, hub: { voice: 'off', onToggle }, ...props };
  const view = render(<Graph {...all} />);
  const again = (next: Partial<GraphProps>) => view.rerender(<Graph {...all} {...next} />);
  return { onSelect, onToggle, again, user: userEvent.setup() };
}

const point = (name: RegExp) => screen.getByRole('button', { name });
const written = (name: RegExp) => point(name).classList.contains('jg-labelled');

describe('living map', () => {
  it('has a button for every node, with status in words, and writes only the first level', () => {
    show();
    for (const { label } of nodes) expect(point(new RegExp(`^${label}`))).toBeTruthy();
    expect(point(/^Label crates, ticket, closing, EX-1, In Review, 1 needs you$/).textContent).toContain('closing');
    expect(point(/^web-stand/).getAttribute('aria-label')).toContain('2 on board');
    expect(point(/^web-stand/).getAttribute('aria-label')).toContain('pull request draft');
    expect(written(/^Orchard/)).toBe(true);
    expect(written(/^Label crates/)).toBe(false);
    expect(point(/^Orchard/).textContent).toContain('‖ 1');
  });

  it('toggles voice from the core without selecting', async () => {
    const { user, onSelect, onToggle } = show();
    fireEvent.click(point(/^Jarvis/));
    point(/^Jarvis/).focus();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    expect(onToggle).toHaveBeenCalledTimes(3);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('opens a branch a level at a time, a node together with its panel; Escape and the core go back', () => {
    const { onSelect, onToggle } = show();
    fireEvent.click(point(/^Orchard/));
    expect(written(/^Label crates/)).toBe(true);
    expect(written(/^web-stand/)).toBe(false);
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(point(/^Label crates/));
    expect(written(/^web-stand/)).toBe(true);
    expect(onSelect).toHaveBeenLastCalledWith('t');
    fireEvent.click(point(/^web-stand/));
    expect(onSelect).toHaveBeenLastCalledWith('r');
    fireEvent.keyDown(point(/^web-stand/), { key: 'Escape' });
    expect(written(/^web-stand/)).toBe(true);
    fireEvent.keyDown(point(/^web-stand/), { key: 'Escape' });
    expect(written(/^web-stand/)).toBe(false);
    expect(written(/^Label crates/)).toBe(true);
    fireEvent.click(point(/^Jarvis/));
    expect(written(/^Label crates/)).toBe(false);
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('names its bar buttons in tooltips, and Escape closes one before it goes back', async () => {
    const { user } = show();
    fireEvent.click(point(/^Orchard/));
    await user.hover(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByRole('tooltip').textContent).toBe('Zoom in');
    fireEvent.keyDown(point(/^Label crates/), { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(written(/^Label crates/)).toBe(true);
    fireEvent.keyDown(point(/^Label crates/), { key: 'Escape' });
    expect(written(/^Label crates/)).toBe(false);
  });

  it('walks with the arrow keys, following out of an opened branch, and Home shows everything', async () => {
    const { user } = show();
    point(/^Jarvis/).focus();
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(document.activeElement).toBe(point(/^Label crates/));
    expect(point(/^Label crates/).tabIndex).toBe(0);
    expect(point(/^Jarvis/).tabIndex).toBe(-1);
    fireEvent.click(point(/^Orchard/));
    point(/^Label crates/).focus();
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(
      written(document.activeElement?.getAttribute('aria-label')?.startsWith('web-stand') ? /^web-stand/ : /^Ask/),
    ).toBe(true);
    await user.keyboard('{Home}');
    expect(written(/^Label crates/)).toBe(false);
  });

  it('opens the branch of something selected elsewhere, and clears it first on Escape', () => {
    const { again, onSelect } = show();
    again({ selectedId: 'r' });
    expect(written(/^web-stand/)).toBe(true);
    expect(point(/^web-stand/).getAttribute('aria-current')).toBe('true');
    fireEvent.keyDown(point(/^web-stand/), { key: 'Escape' });
    expect(onSelect).toHaveBeenLastCalledWith(null);
    fireEvent.click(screen.getByRole('button', { name: 'Home' }));
    expect(written(/^web-stand/)).toBe(false);
  });

  it('draws nothing that has finished, and fades out what finishes while on screen', () => {
    const agent = (status: 'live' | 'finished') => node('a', 'agent', 'hub', { label: 'Night run', status });
    const { again } = show({ nodes: [...nodes, agent('live')] });
    expect(point(/^Night run/)).toBeTruthy();
    again({ nodes: [...nodes, agent('finished')] });
    expect(screen.queryByRole('button', { name: /Night run/ })).toBeNull();
    const ghost = document.querySelector('.jg-gone') as HTMLElement;
    expect(ghost).toBeTruthy();
    fireEvent.animationEnd(ghost);
    expect(document.querySelector('.jg-gone')).toBeNull();
  });

  it('puts what needs the user first in an opened branch', async () => {
    const { user } = show();
    fireEvent.click(point(/^Orchard/));
    fireEvent.click(point(/^Label crates/));
    point(/^Label crates/).focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(point(/^Ask about labels/));
  });

  it('silences a voice that is on with the same click that leaves a branch', () => {
    const onToggle = vi.fn();
    show({ hub: { voice: 'speaking', onToggle } });
    fireEvent.click(point(/^Orchard/));
    fireEvent.click(point(/^Jarvis/));
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(written(/^Label crates/)).toBe(false);
  });

  it("writes a ticket's key once", () => {
    show({
      nodes: [...nodes, node('k', 'ticket', 'p', { label: 'Stack boxes', ticketKey: 'EX-2', itemId: 'EX-2' })],
    });
    expect(point(/^Stack boxes/).textContent?.match(/EX-2/g)).toHaveLength(1);
    expect(
      point(/^Stack boxes/)
        .getAttribute('aria-label')
        ?.match(/EX-2/g),
    ).toHaveLength(1);
  });

  it('gives up the width under a side panel, and takes it back', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1440);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(420);
    const panel = document.createElement('aside');
    panel.className = 'side-panel';
    render(
      <main>
        <Graph nodes={nodes} selectedId={null} onSelect={() => {}} hub={{ voice: 'off', onToggle: () => {} }} />
      </main>,
    );
    const map = screen.getByRole('region');
    screen.getByRole('main').append(panel);
    await waitFor(() => expect(map.style.paddingRight).toBe('420px'));
    panel.classList.add('side-panel--left');
    await waitFor(() => expect(map.style.paddingLeft).toBe('420px'));
    panel.remove();
    await waitFor(() => expect(map.style.paddingLeft).toBe('0px'));
    vi.restoreAllMocks();
  });

  it('offers the same tree as a list', () => {
    const { onSelect } = show();
    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    fireEvent.click(screen.getByRole('button', { name: /^EX-1 Label crates/ }));
    expect(onSelect).toHaveBeenLastCalledWith('t');
  });

  it('says listening while dictation records', () => {
    show({ hub: { voice: 'idle', listening: true, onToggle: () => {} } });
    expect(point(/^Jarvis/).textContent).toContain('listening');
  });

  it('falls back to the list without WebGL', () => {
    const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    show();
    expect(screen.getByText(/3D view unavailable/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'List' })).toBeNull();
    spy.mockReturnValue({} as never);
  });
});

describe('zooming the map', () => {
  it('offers buttons and keys, and leaves the page zoom shortcuts to the browser', () => {
    render(<Graph nodes={dayMap()} selectedId={null} onSelect={() => {}} hub={{ voice: 'off', onToggle: () => {} }} />);
    const map = screen.getByRole('region');
    for (const name of ['Zoom in', 'Zoom out']) expect(map.querySelector(`[aria-label="${name}"]`)).toBeTruthy();
    expect(fireEvent.keyDown(map, { key: '+' })).toBe(false);
    expect(fireEvent.keyDown(map, { key: '+', ctrlKey: true })).toBe(true);
    expect(fireEvent.keyDown(map, { key: '-', metaKey: true })).toBe(true);
  });

  it('takes the wheel over the map only', () => {
    const { container } = render(
      <Graph nodes={dayMap()} selectedId={null} onSelect={() => {}} hub={{ voice: 'off', onToggle: () => {} }} />,
    );
    expect(fireEvent.wheel(container.querySelector('.jg-stage') as Element, { deltaY: -100 })).toBe(false);
    expect(fireEvent.wheel(container.querySelector('.jg-tools') as Element, { deltaY: -100 })).toBe(true);
  });
});

describe('important work in an opened branch', () => {
  it('is ringed and written out with its reason and what it relates to', () => {
    stubLayout();
    stubWebGL();
    const nodes = [
      node('hub', 'hub', null, { label: 'Jarvis' }),
      node('board', 'product', 'hub', { label: 'Action board' }),
      node('a', 'item', 'board', { label: 'Rotate the demo key', meta: { rank: 1, prio: 'p1', why: 'It expires' } }),
      node('b', 'item', 'board', { label: 'Tidy the notes', meta: { rank: 20 } }),
    ];
    render(<Graph nodes={nodes} selectedId={null} onSelect={() => {}} hub={{ voice: 'off', onToggle: () => {} }} />);
    fireEvent.click(screen.getByRole('button', { name: /^Action board/ }));
    const hot = screen.getByRole('button', { name: /^Rotate the demo key.*P1 · It expires, Action board$/ });
    expect(hot.className).toContain('jg-hot');
    expect(hot.textContent).toContain('P1 · It expires');
    expect(screen.getByRole('button', { name: /^Tidy the notes/ }).className).not.toContain('jg-hot');
  });
});

describe('important work on the whole map', () => {
  it('writes out the top three of a kind and every P0, counts them on the branch and opens the panel on a click', () => {
    stubLayout();
    stubWebGL();
    const onSelect = vi.fn();
    const nodes = [
      node('hub', 'hub', null, { label: 'Jarvis' }),
      node('board', 'product', 'hub', { label: 'Action board' }),
      ...[1, 2, 3, 4, 5, 6, 7].map((n) =>
        node(`i${n}`, 'item', 'board', { label: `Sample ${n}`, meta: { rank: n, why: 'It expires' } }),
      ),
      ...[1, 2, 3, 4].map((n) => node(`z${n}`, 'item', 'board', { label: `Outage ${n}`, meta: { prio: 'p0' } })),
    ];
    const { container } = render(
      <Graph nodes={nodes} selectedId={null} onSelect={onSelect} hub={{ voice: 'off', onToggle: () => {} }} />,
    );
    expect(container.querySelectorAll('.jg-hot')).toHaveLength(7);
    expect(screen.getByRole('button', { name: /^Action board.*7 important/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Sample 1/ }));
    expect(onSelect).toHaveBeenCalledWith('i1');
  });
});

describe('going down and back up', () => {
  const trail = () => screen.getByRole('navigation', { name: 'Trail' });
  const steps = () => [...trail().querySelectorAll('li')].map((li) => li.querySelector('.jg-step-name')?.textContent);

  it('keeps the levels above as a trail, the node in the middle last, and goes back from it', () => {
    show();
    expect(screen.queryByRole('navigation', { name: 'Trail' })).toBeNull();
    fireEvent.click(point(/^Orchard/));
    fireEvent.click(point(/^Label crates/));
    expect(steps()).toEqual(['Jarvis', 'Orchard', 'Label crates']);
    expect(trail().querySelector('ol [aria-current="location"]')?.textContent).toBe('Label crates');
    // Each level is named once: in the trail, not on the map as well.
    fireEvent.click(point(/^Orchard/));
    expect(steps()).toEqual(['Jarvis', 'Orchard']);
    expect(document.activeElement).toBe(point(/^Orchard/));
  });

  it('goes up one level with the browser Back button', async () => {
    show();
    fireEvent.click(point(/^Orchard/));
    fireEvent.click(point(/^Label crates/));
    window.history.back();
    await waitFor(() => expect(steps()).toEqual(['Jarvis', 'Orchard']));
    window.history.back();
    await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Trail' })).toBeNull());
  });

  it('puts any node with a panel in the middle, and opens the panel, with one click', () => {
    const { onSelect } = show();
    fireEvent.click(point(/^Label crates/));
    expect(steps()).toEqual(['Jarvis', 'Orchard', 'Label crates']);
    expect(onSelect.mock.calls).toEqual([['t']]);
    // One with nothing inside as well.
    fireEvent.click(point(/^web-stand/));
    expect(steps()).toEqual(['Jarvis', 'Orchard', 'Label crates', 'web-stand']);
    expect(onSelect.mock.calls).toEqual([['t'], ['r']]);
  });

  it('closes the panel of something else when a branch comes to the middle', () => {
    const { again, onSelect } = show();
    fireEvent.click(point(/^Label crates/));
    again({ selectedId: 't' });
    fireEvent.click(point(/^Orchard/));
    expect(steps()).toEqual(['Jarvis', 'Orchard']);
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  it('goes up one level, not home, when the node in the middle closes', () => {
    const { again } = show();
    fireEvent.click(point(/^Ask about labels/));
    again({ nodes: nodes.filter((n) => n.id !== 'i') });
    expect(steps()).toEqual(['Jarvis', 'Orchard', 'Label crates']);
  });

  it('folds the middle levels into one on a phone', () => {
    const info = levels(toTree(nodes));
    const path = ['hub', 'p', 't', 'i'].map((id) => info.get(id) as NonNullable<ReturnType<typeof info.get>>);
    const onBack = vi.fn();
    render(<Trail path={path} narrow voice="off" onBack={onBack} />);
    expect(steps()).toEqual(['Jarvis', '…', 'Ask about labels']);
    fireEvent.click(point(/^Label crates, levels above/));
    expect(onBack).toHaveBeenCalledWith('t');
  });
});
