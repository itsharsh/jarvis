import { describe, expect, it } from 'vitest';
import { node } from './fixtures';
import { highlighted, isMoveKey, move, productColours, shortTitle, STATUS_LOOK, toTree } from './model';

const tree = [
  node('hub', 'hub', null),
  node('p', 'product', 'hub'),
  node('t', 'ticket', 'p'),
  node('i', 'item', 't', { itemId: 'W1' }),
  node('a', 'agent', 't', { status: 'live' }),
  node('u', 'unblocks', 'hub'),
  node('q', 'item', 'u', { itemId: 'W1' }),
];

describe('model', () => {
  it('drops duplicate ids', () => {
    expect(toTree([...tree, node('p', 'item', 't')])).toHaveLength(tree.length);
  });

  it('lights the path to the hub, for both places an item sits', () => {
    expect([...highlighted(tree, 'i')].sort()).toEqual(['hub', 'i', 'p', 'q', 't', 'u']);
    expect([...highlighted(tree, 't')].sort()).toEqual(['hub', 'p', 't']);
    expect(highlighted(tree, null).size).toBe(0);
    expect(highlighted(tree, 'gone').size).toBe(0);
  });

  it('gives each product branch its own colour', () => {
    const colours = productColours([...tree, node('p2', 'product', 'hub')]);
    expect(colours.get('a')).toBe(1);
    expect(colours.get('p2')).toBe(2);
    expect(colours.has('q')).toBe(false);
  });

  it('walks the tree with the keyboard', () => {
    expect(move(tree, 'hub', 'ArrowRight')).toBe('p');
    expect(move(tree, 'p', 'ArrowDown')).toBe('u');
    expect(move(tree, 'p', 'ArrowUp')).toBe('u');
    expect(move(tree, 't', 'ArrowLeft')).toBe('p');
    expect(move(tree, 'a', 'Home')).toBe('hub');
    expect(move(tree, 'a', 'ArrowRight')).toBe('a');
    expect(move(tree, 'hub', 'ArrowLeft')).toBe('hub');
    expect(move(tree, 'gone', 'Home')).toBe('gone');
    expect(isMoveKey('Home')).toBe(true);
    expect(isMoveKey('a')).toBe(false);
  });

  it('does not repeat the ticket key in the title', () => {
    expect(shortTitle({ label: 'DEMO-1 · Tidy up', ticketKey: 'DEMO-1' })).toBe('Tidy up');
    expect(shortTitle({ label: 'Tidy up', ticketKey: 'DEMO-1' })).toBe('Tidy up');
    expect(shortTitle({ label: 'DEMO-1', ticketKey: 'DEMO-1' })).toBe('DEMO-1');
  });

  it('gives every status but none its own shape and word', () => {
    const shown = Object.entries(STATUS_LOOK).filter(([status]) => status !== 'none');
    expect(new Set(shown.map(([, l]) => l.glyph)).size).toBe(shown.length);
    expect(shown.every(([, l]) => l.word)).toBe(true);
  });
});
