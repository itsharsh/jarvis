// Counts are per branch: run the real server steps over branches of different sizes and read the labels.
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error the server modules are plain JavaScript without types
import { toSnapshot } from '../../../snapshot.mjs';
// @ts-expect-error the server modules are plain JavaScript without types
import { arrange } from '../../../work.mjs';
import type { Snapshot } from '../../../shared/types';
import { Graph } from './Graph';
import { stubLayout, stubWebGL } from './jsdomLayout';

vi.mock('./Scene3D', () => ({ default: () => null }));

const item = (id: string, quick = false) => ({ id, title: `Sort crate ${id}`, prio: 'p2', mins: 5, quick });
const vertical = (name: string, items: string[]) => ({ name, match: [], tickets: [], items });

const build = arrange as (input: unknown) => unknown;
const snap = toSnapshot as (input: unknown) => Snapshot;
const tracked = (id: string) => ({ id, text: `Sort crate ${id}` });
const { nodes } = snap({
  now: 0,
  nodes: build({
    nodes: [],
    board: { items: [item('A1', true), item('A2'), item('A3')] },
    groups: [{ title: 'Yard', items: ['S1', 'S2', 'S3', 'S4', 'S5'].map(tracked) }],
    work: [
      { name: 'Orchard', verticals: [vertical('Packing', ['A1', 'S1', 'S2', 'S3', 'S4'])] },
      { name: 'Harbour', verticals: [vertical('Loading', ['S5'])] },
    ],
  }),
});

beforeEach(() => {
  stubLayout();
  stubWebGL();
});

describe('branch counts', () => {
  it('gives every branch its own open and waiting numbers', () => {
    render(<Graph nodes={nodes} selectedId={null} onSelect={() => {}} hub={{ voice: 'off', onToggle: () => {} }} />);
    const text = (name: RegExp) => screen.getByRole('button', { name }).textContent;
    expect(text(/^Orchard, product/)).toBe('Orchard4');
    expect(text(/^Packing, vertical/)).toBe('Packing4');
    expect(text(/^Harbour, product/)).toBe('Harbour1');
    expect(text(/^Loading, vertical/)).toBe('Loading1');
    expect(text(/^Action board/)).toBe('Action board2');
    expect(text(/^Quick unblocks/)).toBe('Quick unblocks‖1◆ 1');
  });

  it('puts only quick items under Quick unblocks', () => {
    expect(nodes.filter((n) => n.parentId === 'quick').map((n) => n.itemId)).toEqual(['A1']);
  });
});
