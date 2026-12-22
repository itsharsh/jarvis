// The 3D view is fetched on its own. When that fetch fails the visitor gets the list, never an empty page.
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { node } from './fixtures';
import { stubLayout, stubWebGL } from './jsdomLayout';

const chunk = vi.hoisted(() => ({ fetches: 0, failures: 0 }));
vi.mock('./scene3dChunk', () => ({
  scene3dChunk: async () => {
    if (++chunk.fetches <= chunk.failures) throw new TypeError('Failed to fetch dynamically imported module');
    return { default: () => <p>the 3D scene</p> };
  },
}));

const nodes = [node('hub', 'hub', null, { label: 'Jarvis' }), node('p', 'product', 'hub', { label: 'Orchard' })];

beforeEach(() => {
  stubLayout();
  stubWebGL();
  vi.resetModules(); // lazy() keeps what it loaded
  chunk.fetches = 0;
});

async function show() {
  const { Graph } = await import('./Graph');
  render(<Graph nodes={nodes} selectedId={null} onSelect={() => {}} hub={{ voice: 'off', onToggle: () => {} }} />);
}

describe('loading the 3D view', () => {
  it('tries once more after a failed fetch', async () => {
    chunk.failures = 1;
    await show();
    expect(await screen.findByText('the 3D scene')).toBeTruthy();
    expect(chunk.fetches).toBe(2);
    expect(screen.queryByText(/3D view unavailable/)).toBeNull();
  });

  it('shows the list when the second try fails too', async () => {
    chunk.failures = 2;
    await show();
    expect(await screen.findByText(/3D view unavailable/)).toBeTruthy();
    expect(chunk.fetches).toBe(2);
    expect(screen.getByRole('button', { name: /Orchard/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'List' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Zoom in' })).toBeNull();
  });
});
