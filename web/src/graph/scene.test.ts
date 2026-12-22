import { describe, expect, it } from 'vitest';
import { bigMap, dayMap, nineBranches, node } from './fixtures';
import { arrange, cardBox, describe as summarise, labelBox, spinOf, type Target } from './scene';
import { place, World } from './world';

const desk = { width: 1440, height: 850 };
const phone = { width: 390, height: 780 };
const shortPhone = { width: 390, height: 607 };
const info = summarise(dayMap());
const at = (targets: ReadonlyMap<string, Target>, id: string) => targets.get(id) as Target;

describe('summarise', () => {
  it('counts what waits underneath and marks where an agent is running', () => {
    expect(info.get('board')?.waiting).toBe(16);
    expect(info.get('p0')?.working).toBe(true);
    expect(info.get('p3')?.working).toBe(false);
    expect(info.get('p0-v0-t0-a')?.depth).toBe(5);
  });
});

describe('load', () => {
  const live = (id: string, parent: string, kind: 'agent' | 'shell', pace = 0) =>
    node(id, kind, parent, { status: 'live', meta: { pace } });
  const busy = summarise([
    node('hub', 'hub', null),
    node('a', 'product', 'hub'),
    node('b', 'product', 'hub'),
    node('t', 'ticket', 'a'),
    live('quick', 't', 'agent', 12),
    live('slow', 't', 'agent'),
    live('sh', 'slow', 'shell'),
    node('over', 'agent', 'b', { status: 'finished', meta: { pace: 12 } }),
  ]);
  const load = (id: string) => busy.get(id)?.load;

  it('adds up everything running underneath, and counts steps', () => {
    expect([load('quick'), load('slow'), load('sh')]).toEqual([3, 1.5, 0.5]);
    expect([load('t'), load('a'), load('hub')]).toEqual([4.5, 4.5, 4.5]);
    expect([load('b'), load('over')]).toEqual([0, 0]);
  });

  it('counts work once, however many live levels it is under', () => {
    const live = (id: string, kind: 'product' | 'ticket' | 'item' | 'repo', parent: string) =>
      node(id, kind, parent, { status: 'live' });
    const deep = summarise([
      node('hub', 'hub', null),
      live('p', 'product', 'hub'),
      live('t', 'ticket', 'p'),
      live('i', 'item', 't'),
      live('r', 'repo', 'i'),
      node('agent', 'agent', 'r', { status: 'live' }),
      live('alone', 'item', 'hub'),
    ]);
    expect(['agent', 'r', 'i', 't', 'p', 'alone', 'hub'].map((id) => deep.get(id)?.load)).toEqual([
      1, 1, 1, 1, 1, 0.5, 1.5,
    ]);
  });

  it('spins faster with load, up to a limit', () => {
    expect(spinOf(0)).toBeGreaterThan(0);
    expect(spinOf(1)).toBeGreaterThan(spinOf(0));
    expect(spinOf(4.5)).toBeGreaterThan(spinOf(3));
    expect(spinOf(1000)).toBeLessThanOrEqual(6);
  });
});

describe('the whole map', () => {
  const targets = arrange(info, 'hub', desk);

  it('places every node, and writes only the core, the products and the two lists', () => {
    expect(targets.size).toBe(info.size);
    const written = [...targets].filter(([, t]) => t.label && !t.card).map(([id]) => id);
    expect(written.sort()).toEqual(['board', 'hub', 'p0', 'p1', 'p2', 'p3', 'p4', 'quick']);
    expect([...targets.values()].filter((t) => t.card)).toHaveLength(6); // three P1 and three others
  });

  it('gives lone agents no place: they circle the core unnamed', () => {
    const loose = at(targets, 'loose');
    expect(loose).toMatchObject({ label: null, orbit: true });
    expect(Math.hypot(loose.x, loose.y)).toBeLessThan(170);
  });

  it('never puts a point or another name on a written name', () => {
    for (const map of [dayMap(), bigMap()]) {
      const each = summarise(map);
      for (const screen of [desk, phone, shortPhone]) {
        const placed = arrange(each, 'hub', screen);
        const names = [...placed]
          .filter(([id, t]) => t.label && id !== 'hub')
          .map(([id, t]) => ({
            id,
            box: t.card ? cardBox(t, screen !== desk) : labelBox(each.get(id)?.node.label ?? '', t, screen !== desk),
          }));
        for (const { id, box } of names) {
          for (const [other, t] of placed) {
            if (other === id) continue;
            const over = t.x > box.left && t.x < box.right && t.y > box.top && t.y < box.bottom;
            expect(over, `${other} on the name of ${id}`).toBe(false);
          }
          for (const next of names.filter((n) => n.id > id)) {
            const b = next.box;
            const over = box.left < b.right && b.left < box.right && box.top < b.bottom && b.top < box.bottom;
            expect(over, `${next.id} on ${id}`).toBe(false);
          }
        }
      }
    }
  });

  it('keeps written-out work clear of the next branch when nine share a phone', () => {
    const nine = summarise(nineBranches());
    for (const height of [780, 740, 700, 607]) {
      const placed = arrange(nine, 'hub', { width: 390, height });
      const cards = [...placed].filter(([, t]) => t.card);
      expect(cards.length).toBeGreaterThan(0);
      for (const [id, card] of cards) {
        const box = cardBox(card, true);
        for (const [other, t] of placed) {
          if (other === id) continue;
          const [dx, dy] = [Math.max(box.left - t.x, t.x - box.right), Math.max(box.top - t.y, t.y - box.bottom)];
          expect(Math.max(dx, dy), `${other} on ${id} at ${height}`).toBeGreaterThanOrEqual(t.size);
        }
      }
    }
  });

  it('keeps every branch name readable on a very short phone, writing out fewer tickets', () => {
    const nine = summarise(nineBranches());
    for (const height of [607, 500, 427]) {
      const placed = arrange(nine, 'hub', { width: 390, height });
      const rows = [...placed]
        .filter(([id, t]) => id !== 'hub' && t.label && !t.card)
        .map(([, t]) => t)
        .sort((a, b) => a.y - b.y);
      expect(rows).toHaveLength(9);
      rows.forEach((row, i) => {
        if (i) expect(row.y - (rows[i - 1] as Target).y, `row ${i} at ${height}`).toBeGreaterThanOrEqual(21);
        expect(row.y + row.size).toBeLessThanOrEqual(height / 2);
      });
    }
  });

  it('draws branches as large orbs, clearly between the core and what is inside them', () => {
    for (const [screen, least] of [
      [desk, 22],
      [phone, 16],
    ] as const) {
      const placed = arrange(info, 'hub', screen);
      expect(at(placed, 'p0').size).toBeGreaterThanOrEqual(least);
      expect(at(placed, 'hub').size).toBeGreaterThan(at(placed, 'p0').size);
      expect(at(placed, 'p0').size).toBeGreaterThan(2 * at(placed, 'p0-v0').size - (screen === phone ? 4 : 0));
      expect(at(placed, 'p0-v0').size).toBeGreaterThanOrEqual(at(placed, 'p0-v0-t0').size);
    }
    const open = arrange(info, 'board', desk);
    expect(at(open, 'board').size).toBeGreaterThan(at(open, 'b1').size);
    expect(at(open, 'b1').size).toBeGreaterThanOrEqual(12);
  });

  it('keeps about 150 nodes on the screen', () => {
    const big = summarise(bigMap());
    for (const screen of [desk, phone]) {
      for (const t of arrange(big, 'hub', screen).values()) {
        expect(Math.abs(t.x)).toBeLessThanOrEqual(screen.width / 2);
        expect(Math.abs(t.y)).toBeLessThanOrEqual(screen.height / 2);
      }
    }
  });

  it('does not move when only a status changes', () => {
    const changed = dayMap().map((n) =>
      n.status === 'none' || n.status === 'idle' ? { ...n, status: 'live' as const } : n,
    );
    expect([...arrange(summarise(changed), 'hub', desk)]).toEqual([...targets]);
  });
});

describe('an opened branch', () => {
  it('unfolds its children with room between the rows and pushes the rest away', () => {
    const targets = arrange(info, 'board', desk);
    const kids = info.get('board')?.children ?? [];
    for (const side of ['left', 'right']) {
      const ys = kids.filter((id) => at(targets, id).label === side).map((id) => at(targets, id).y);
      expect(ys).toHaveLength(8);
      // The band of the trail stays free.
      expect(Math.min(...ys)).toBeGreaterThan(-desk.height / 2 + 90);
      ys.slice(1).forEach((y, i) => expect(y - (ys[i] as number)).toBeGreaterThanOrEqual(40));
    }
    expect(at(targets, 'p0')).toMatchObject({ near: false, label: null });
    expect(at(targets, 'board')).toMatchObject({ x: 0, near: true });
    const delays = kids.map((id) => at(targets, id).delay);
    expect(delays).toEqual([...delays].sort((a, b) => a - b));
    expect(new Set(delays).size).toBe(16);
    expect(at(targets, 'hub').near).toBe(false);
  });

  it('puts the opened node in the middle and the levels above it along the top', () => {
    const targets = arrange(info, 'p0-v0', desk);
    expect(at(targets, 'p0-v0')).toMatchObject({ x: 0, label: 'below' });
    for (const id of ['hub', 'p0']) {
      expect(at(targets, id)).toMatchObject({ near: false, label: null, pinned: true, y: -desk.height / 2 + 30 });
    }
    expect(at(targets, 'hub').x).toBeLessThan(at(targets, 'p0').x);
  });

  it('goes one level at a time and keeps deeper work as points', () => {
    const targets = arrange(info, 'p0', desk);
    expect(at(targets, 'p0-v0').label).not.toBeNull();
    expect(at(targets, 'p0-v0-t0')).toMatchObject({ near: true, label: null });
  });

  it('stacks in one column on a phone', () => {
    const targets = arrange(info, 'board', phone);
    expect((info.get('board')?.children ?? []).every((id) => at(targets, id).label === 'right')).toBe(true);
  });

  it('puts a node with nothing inside in the middle too, under its trail', () => {
    const targets = arrange(info, 'b1', desk);
    expect(at(targets, 'b1')).toMatchObject({ x: 0, near: true, label: 'below' });
    expect([...targets].filter(([, t]) => t.near).map(([id]) => id)).toEqual(['b1']);
    expect(at(targets, 'board').pinned).toBe(true);
  });

  it('falls back to the whole map for a focus that is gone', () => {
    const whole = [...arrange(info, 'hub', desk)];
    expect([...arrange(info, 'gone', desk)]).toEqual(whole);
    expect(arrange(new Map(), 'hub', desk).size).toBe(0);
  });
});

describe('World', () => {
  const small = summarise([node('hub', 'hub', null), node('a', 'product', 'hub')]);
  const parents = new Map([...small].map(([id, i]) => [id, i.parent]));

  it('glides to the target and keeps drifting, but jumps and rests when motion is off', () => {
    const world = new World();
    const targets = arrange(small, 'hub', desk);
    world.aim(targets, parents);
    world.step(1 / 60, false);
    const body = world.bodies.get('a') as NonNullable<ReturnType<typeof world.bodies.get>>;
    expect(Math.abs(body.y)).toBeLessThan(Math.abs(body.target.y));
    world.step(1, true);
    const rest = [body.px, body.py];
    expect(rest).toEqual([body.target.x, body.target.y]);
    world.step(1, true);
    expect([body.px, body.py]).toEqual(rest);
    for (let i = 0; i < 120; i += 1) world.step(1 / 60, false);
    expect([body.px, body.py]).not.toEqual(rest);
  });

  it('turns busy nodes faster, changes speed smoothly and rests when motion is off', () => {
    const world = new World();
    world.aim(arrange(small, 'hub', desk), parents);
    const load = new Map([['a', { load: 5 }]]);
    const turn = (id: string) => world.bodies.get(id)?.turn as number;
    world.step(1 / 60, false, load);
    const first = turn('a');
    expect(first).toBeLessThan(spinOf(1) / 60);
    for (let i = 0; i < 240; i += 1) world.step(1 / 60, false, load);
    expect(turn('a')).toBeGreaterThan(turn('hub') * 4);
    const rest = turn('a');
    world.step(1, true, load);
    expect(turn('a')).toBe(rest);
  });

  it('drops nodes that left, and moves the buttons from the centre of the screen', () => {
    const world = new World();
    world.aim(arrange(small, 'hub', desk), parents);
    world.step(1, true);
    const button = document.createElement('button');
    place(
      world,
      new Map([
        ['hub', button],
        ['nobody', button],
      ]),
      desk,
    );
    expect(button.style.transform).toBe('translate3d(720.0px, 425.0px, 0)');
    world.aim(new Map(), parents);
    expect(world.bodies.size).toBe(0);
  });
});

describe('World zoom', () => {
  it('moves and grows the map with the view, but leaves the pinned core in its corner', () => {
    const open = summarise([node('hub', 'hub', null), node('a', 'product', 'hub'), node('t', 'ticket', 'a')]);
    const world = new World();
    world.aim(arrange(open, 'a', desk), new Map([...open].map(([id, i]) => [id, i.parent])));
    world.step(1, true);
    const at = (id: string) => world.bodies.get(id) as NonNullable<ReturnType<typeof world.bodies.get>>;
    const before = { hub: at('hub').sx, t: at('t').sx };
    world.goal = { k: 2, x: 30, y: 0 };
    expect(world.moving).toBe(true);
    world.step(1, true);
    expect(world.moving).toBe(false);
    expect(at('hub').sx).toBe(before.hub);
    expect(at('hub').grow).toBe(1);
    expect(at('t').sx).toBeCloseTo(30 + 2 * before.t);
    expect(at('t').grow).toBeCloseTo(Math.SQRT2);
  });
});
