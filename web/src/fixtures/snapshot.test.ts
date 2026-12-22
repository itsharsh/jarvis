import { expect, test } from 'vitest';
import { fixture } from './snapshot';

test('the fixture is a valid tree of about 200 nodes', () => {
  const seen = new Set<string | null>([null]);
  for (const node of fixture.nodes) {
    expect(seen.has(node.parentId), node.id).toBe(true);
    expect(seen.has(node.id), node.id).toBe(false);
    seen.add(node.id);
  }
  expect(fixture.nodes.length).toBeGreaterThan(180);
  expect(fixture.nodes.length).toBeLessThan(230);
});
