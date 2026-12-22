import type { Spot } from './view';
// Pure: where every node of the living map should be, for a given focus and screen. Screen pixels
// with the middle of the stage at 0,0 and y downwards; z runs from -1 (far) to 1 (near).
// Status never moves anything.
import type { TreeNode } from '../../../shared/types';
import { marks, today, type Mark } from './importance';
import { lineage, productColours } from './model';

/** How many levels under the focused node carry a written label. */
export const LABEL_DEPTH = 1;
/** How many children of an opened branch carry a written label; the rest stay as points. */
export const LABEL_LIMIT = Infinity;
const NARROW = 700;
/** How many of an opened branch's important nodes are written out; a P0 always is. */
export const CARD_LIMIT = 9;
/** How wide a written-out node may grow. */
export const CARD_WIDTH = 340;
/** How many are written out on the whole map, and on a phone. */
export const HOME_CARDS = 9;
export const HOME_CARDS_NARROW = 3;
const CARD_HIGH = 54;
const CARD_HIGH_NARROW = 50;
const GOLDEN = 0.618033988749895;
const DEPTHS = [0.5, -0.4, 0.15, -0.2, 0.35, -0.5, 0, 0.45];
/** What gets a place and a name of its own on the whole map; anything else circles the core. */
const BRANCHES = new Set(['product', 'unblocks', 'sessions', 'followups']);
/** Only holds other nodes; anything else has a panel of its own to show. */
export const isBranch = ({ kind }: TreeNode) => BRANCHES.has(kind) || kind === 'vertical';

export interface Info {
  node: TreeNode;
  depth: number;
  parent: string | null;
  children: string[];
  /** Product number 1 to 8, or 0 for everything outside a product. */
  colour: number;
  /** How many nodes underneath need the user. */
  waiting: number;
  /** An agent or shell is running here or underneath. */
  working: boolean;
  /** How much is being done here and underneath: 0 is nothing. Sets how fast it spins. */
  load: number;
  /** Set on important nodes. */
  mark?: Mark;
  /** How many important things are underneath. */
  hot: number;
}

export type LabelSide = 'left' | 'right' | 'above' | 'below';

export interface Target {
  x: number;
  y: number;
  z: number;
  /** Radius of the light, in pixels. */
  size: number;
  alpha: number;
  /** Where the written label goes, or null for a point named only on hover and focus. */
  label: LabelSide | null;
  /** Room for the label. */
  room: number;
  /** Part of the current view: false for everything that has receded. */
  near: boolean;
  /** Its filament is a main one: bright, several strands, carrying pulses. */
  feed: boolean;
  /** Seconds to wait before moving, so that a branch unfolds one item at a time. */
  delay: number;
  /** Written out in full: title, reason and what it relates to. */
  card?: boolean;
  /** The node its filament starts from, when that is not its parent. */
  anchor?: string;
  /** Sways around the core instead of holding a place. */
  orbit: boolean;
  /** No thread to its parent. */
  loose?: boolean;
  /** Stays where it is on screen while the map is zoomed. */
  pinned?: boolean;
}

/** A rectangle that written words take up, relative to the middle of the stage. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Screen {
  width: number;
  height: number;
}

/**
 * What a node does itself: 1 for a running agent, up to 3 the more steps it takes; less for a shell, or an
 * item in progress with nothing running under it (`over` is false). Anything else is live only because of
 * what it holds, which is counted there.
 */
function loadOf({ kind, status, meta }: TreeNode, over: boolean): number {
  if (status !== 'live') return 0;
  if (kind === 'hub' || kind === 'agent') return 1 + Math.min(meta?.pace ?? 0, 12) / 6;
  return kind === 'shell' || (kind === 'item' && !over) ? 0.5 : 0;
}

/** Turning speed in radians a second: a slow turn at rest, faster with load, never a blur. */
export const spinOf = (load: number) => 0.35 + 5.65 * (1 - Math.exp(-load / 5));

export function describe(tree: readonly TreeNode[], now = today()): Map<string, Info> {
  const byId = new Map(tree.map((n) => [n.id, n]));
  const colours = productColours(tree);
  // Only the first few of each kind stand out, so they are easy to see.
  const marked = new Map([...marks(tree, now)].filter(([, mark]) => mark.top));
  const info = new Map<string, Info>(
    tree.map((node) => [
      node.id,
      {
        node,
        depth: lineage(byId, node.id).length - 1,
        parent: node.parentId,
        children: [],
        colour: colours.get(node.id) ?? 0,
        waiting: 0,
        working: false,
        load: 0,
        hot: 0,
        ...(marked.has(node.id) && { mark: marked.get(node.id) as Mark }),
      },
    ]),
  );
  const busy = new Set(tree.filter((n) => n.status === 'live').map((n) => n.parentId));
  for (const node of tree) {
    if (node.parentId !== null) info.get(node.parentId)?.children.push(node.id);
    const running = node.status === 'live' && (node.kind === 'agent' || node.kind === 'shell');
    const load = loadOf(node, busy.has(node.id));
    for (const id of lineage(byId, node.id)) {
      const entry = info.get(id) as Info;
      entry.load += load;
      if (running) entry.working = true;
      if (node.status === 'waiting' && id !== node.id) entry.waiting += 1;
    }
  }
  // Counted once however many places it shows in.
  const inside = new Map<string, Set<string>>();
  for (const [id, mark] of marked) {
    if (mark.repeat) continue;
    for (const above of lineage(byId, id).slice(1)) {
      const found = inside.get(above) ?? new Set();
      inside.set(above, found.add(mark.from));
      (info.get(above) as Info).hot = found.size;
    }
  }
  return info;
}

/** Every node underneath, nearest first within each child. */
function under(info: ReadonlyMap<string, Info>, id: string): string[] {
  return (info.get(id)?.children ?? []).flatMap((child) => [child, ...under(info, child)]);
}

/** Radius of the light by depth: the core, branches, then ever smaller, all big enough to hit. */
const sizeAt = (depth: number) => [58, 26, 10, 8.5, 7][Math.min(depth, 4)] as number;
/** Half the width of a node's button, which its words sit just outside. */
export const reach = (size: number) => Math.max(12, size * 1.4);
const plain = { near: true, feed: false, delay: 0, orbit: false };

/** Generous room for a branch name with its count and its mark, whatever its status. */
export const wordsWide = (name: string, narrow = false) => name.length * (narrow ? 8.8 : 11) + (narrow ? 92 : 112);

export function labelBox(name: string, t: Pick<Target, 'x' | 'y' | 'label' | 'size'>, narrow = false): Box {
  const wide = wordsWide(name, narrow);
  const r = reach(t.size);
  const [top, bottom] = t.label === 'above' ? [-r - 28, -r] : [r, r + 28];
  if (t.label === 'right') return { left: t.x + r + 3, right: t.x + r + 3 + wide, top: t.y - 15, bottom: t.y + 15 };
  return { left: t.x - wide / 2, right: t.x + wide / 2, top: t.y + top, bottom: t.y + bottom };
}

const inside = (box: Box, x: number, y: number, pad: number) =>
  x > box.left - pad && x < box.right + pad && y > box.top - pad && y < box.bottom + pad;

/**
 * Points scattered round their branch, in a sector that opens away from the core. A spot is taken
 * only if it is on the screen, clear of every written word and apart from every other point.
 */
function cloud(
  out: Map<string, Target>,
  ids: readonly string[],
  at: { x: number; y: number; z: number },
  {
    info,
    screen,
    words,
    taken,
  }: { info: ReadonlyMap<string, Info>; screen: Screen; words: Box[]; taken: { x: number; y: number; gap: number }[] },
) {
  const heading = Math.atan2(at.y, at.x);
  let tried = 0;
  ids.forEach((id, i) => {
    let x = at.x;
    let y = at.y;
    for (let attempt = 0; attempt < 400; attempt += 1) {
      tried += 1;
      const angle = heading + (((tried * GOLDEN) % 1) - 0.5) * 4.4;
      const radius = 40 + 12 * Math.sqrt(tried);
      x = at.x + Math.cos(angle) * radius * 1.15;
      y = at.y + Math.sin(angle) * radius;
      if (
        Math.abs(x) <= screen.width / 2 - 16 &&
        Math.abs(y) <= screen.height / 2 - 16 &&
        !words.some((box) => inside(box, x, y, 16)) &&
        !taken.some((p) => Math.hypot(p.x - x, p.y - y) < p.gap)
      )
        break;
    }
    taken.push({ x, y, gap: 26 });
    out.set(id, {
      ...plain,
      x,
      y,
      z: at.z + (((i * GOLDEN * 7) % 1) - 0.5) * 0.5,
      size: sizeAt((info.get(id) as Info).depth),
      alpha: 0.9,
      label: null,
      room: 260,
    });
  });
}

/** Whatever is running or has failed on its own: small lights circling close to the core. */
function circle(out: Map<string, Target>, ids: readonly string[], narrow: boolean) {
  const base = narrow ? 58 : 118;
  ids.forEach((id, i) => {
    // The lower third is left to the core's name.
    const slot = (i * GOLDEN + 0.1) % 1;
    const angle = (Math.PI * 5) / 6 + slot * ((Math.PI * 4) / 3);
    const radius = base + (i % 3) * (narrow ? 8 : 17);
    out.set(id, {
      ...plain,
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
      z: 0,
      size: narrow ? 5.5 : 7.5,
      alpha: 0.9,
      label: null,
      room: 260,
      orbit: true,
    });
  });
}

/** The most important things anywhere, each named once: an item rather than the ticket it lifts. */
function mostImportant(info: ReadonlyMap<string, Info>, count: number): string[] {
  const rated = [...info.values()].flatMap(({ node, mark }) => (mark && !mark.repeat ? [{ id: node.id, mark }] : []));
  const own = new Set(rated.filter((r) => r.mark.from === r.id).map((r) => r.id));
  return rated
    .filter((r) => r.mark.from === r.id || !own.has(r.mark.from))
    .sort((a, b) => a.mark.order - b.mark.order)
    .filter((r, i) => i < count || r.mark.group === 'p0')
    .map((r) => r.id);
}

/** The branch a node belongs to, or the core. */
function branchOf(info: ReadonlyMap<string, Info>, id: string): string {
  let at = info.get(id) as Info;
  while (at.depth > 1) at = info.get(at.parent as string) as Info;
  return at.node.id;
}

const overlap = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** What a written-out node covers: its point and its lines beside it. */
export function cardBox(t: Pick<Target, 'x' | 'y' | 'size' | 'label' | 'room'>, narrow = false): Box {
  const high = narrow ? CARD_HIGH_NARROW - 2 : CARD_HIGH;
  const side = t.label === 'left' ? -1 : 1;
  const near = t.x - side * reach(t.size);
  const far = t.x + side * (reach(t.size) + 3 + t.room);
  return {
    left: Math.min(near, far),
    right: Math.max(near, far),
    top: t.y - high / 2,
    bottom: t.y + high / 2,
  };
}

/** A written-out node beside its branch, where it covers nothing: nearest first, outwards first. */
function beside(at: Target, screen: Screen, busy: readonly Box[]): { target: Target; box: Box } | null {
  const size = 9;
  const r = reach(size);
  const out = at.x < 0 ? -1 : 1;
  const gap = reach(at.size) + 40;
  for (const wide of [290, 230, 180]) {
    for (let n = 0; n <= 16; n += 1) {
      // 0, -1, 1, -2, 2 and so on, in half rows.
      const rows = (n % 2 ? -(n + 1) : n) / 4;
      const y = at.y + rows * (CARD_HIGH + 8);
      for (const [x, side] of [
        [at.x + out * gap, out],
        [at.x - out * gap, -out],
        [at.x - wide / 2, 1],
        // Hard against the edge of the screen, on the branch's own side.
        [out * (screen.width / 2 - 12 - r - wide), out],
      ] as const) {
        const label: LabelSide = side < 0 ? 'left' : 'right';
        const box = cardBox({ x, y, size, label, room: wide });
        if (
          box.left < -screen.width / 2 + 8 ||
          box.right > screen.width / 2 - 8 ||
          box.top < -screen.height / 2 + 8 ||
          box.bottom > screen.height / 2 - 8 ||
          busy.some((other) => overlap(box, other))
        )
          continue;
        return { box, target: { ...plain, x, y, z: 0.2, size, alpha: 1, label, room: wide, feed: true, card: true } };
      }
    }
  }
  return null;
}

/** On a phone, the least room between two branches: their names, and names with rows of points under them. */
const NAME_STEP = 22;
const ROOMY_STEP = 62;

/** The whole map: the core, its branches around it, everything else as points. */
function overview(info: ReadonlyMap<string, Info>, hub: string, screen: Screen): Map<string, Target> {
  const narrow = screen.width < NARROW;
  const out = new Map<string, Target>();
  const coreY = narrow ? -screen.height / 2 + 84 : 0;
  out.set(hub, { ...plain, x: 0, y: coreY, z: 0, size: narrow ? 26 : 58, alpha: 1, label: 'below', room: 200 });
  const top = (info.get(hub) as Info).children;
  const branches = top.filter((id) => BRANCHES.has((info.get(id) as Info).node.kind));
  const loose = top.filter((id) => !branches.includes(id)).flatMap((id) => [id, ...under(info, id)]);
  circle(out, loose, narrow);
  for (const id of loose) if (coreY) (out.get(id) as Target).y += coreY;

  const rx = Math.min(screen.width * 0.32, 500);
  const ry = Math.min(screen.height * 0.34, 340);
  const cards = mostImportant(info, narrow ? HOME_CARDS_NARROW : HOME_CARDS);
  // On a phone the written-out ones sit under their branch, and the branches close up to make room.
  const cardsOf = (id: string) => cards.filter((card) => branchOf(info, card) === id);
  const roomFor = (id: string) => {
    const own = cardsOf(id).length;
    return own && own * CARD_HIGH_NARROW + 16; // and a gap before the next branch's name
  };
  const count = Math.max(branches.length, 1);
  // Tight: points go at the right of a branch's name, not in rows under it.
  const tight = narrow && (cards.length > 0 || (screen.height - 230) / count < ROOMY_STEP);
  const stepNow = () => {
    const cardRoom = narrow ? branches.reduce((sum, id) => sum + roomFor(id), 0) : 0;
    return (screen.height - (tight ? 210 : 230) - cardRoom) / count;
  };
  // The names of the branches come first: a short screen writes out fewer.
  while (narrow && cards.length && stepNow() < NAME_STEP) cards.pop();
  const step = stepNow();
  let below = -screen.height / 2 + (tight ? 196 : 200);
  // From the last written-out line of one branch to the middle of the next: its orb and its
  // points have to stay within this.
  const spare = step - 13;
  const placed = branches.map((id, i) => {
    let at;
    if (narrow) {
      // A phone has no room around the core: the branches hang below it in one column.
      at = { x: -screen.width / 2 + 34, y: below, z: 0 };
      below += step + roomFor(id);
    } else {
      // Half a step off the vertical, so no branch sits on the core's own name.
      const angle = -Math.PI / 2 + ((i + 0.5) / branches.length) * Math.PI * 2;
      const reach = i % 2 ? 0.88 : 1.05;
      at = { x: Math.cos(angle) * rx * reach, y: Math.sin(angle) * ry * reach, z: DEPTHS[i % DEPTHS.length] as number };
    }
    const label: LabelSide = narrow ? 'right' : at.y > ry * 0.35 ? 'above' : 'below';
    const size = narrow ? (tight ? Math.max(8, Math.min(16, spare)) : 18) : sizeAt(1);
    const target: Target = { ...plain, ...at, size, alpha: 1, label, room: 440, feed: true };
    out.set(id, target);
    return { id, target };
  });

  const words = [
    { left: -80, right: 80, top: coreY + (narrow ? 40 : 98), bottom: coreY + (narrow ? 96 : 152) },
    { left: -base(narrow), right: base(narrow), top: coreY - base(narrow), bottom: coreY + base(narrow) },
    ...placed.map(({ id, target }) => labelBox((info.get(id) as Info).node.label, target, narrow)),
  ];
  const taken = placed.map(({ target }) => ({ x: target.x, y: target.y, gap: reach(target.size) + 16 }));
  if (narrow) {
    for (const { id, target } of placed) {
      cardsOf(id).forEach((card, i) => {
        const x = target.x + 26;
        out.set(card, {
          ...plain,
          x,
          y: target.y + reach(target.size) + 12 + i * CARD_HIGH_NARROW + CARD_HIGH_NARROW / 2 - 6,
          z: 0.2,
          size: 7,
          alpha: 1,
          label: 'right',
          room: screen.width / 2 - x - 28,
          feed: true,
          card: true,
          anchor: id,
        });
      });
    }
  } else {
    const busy = [
      ...words,
      { left: -130, right: 130, top: coreY - 130, bottom: coreY + 130 },
      ...placed.map(({ target: t }) => {
        const r = reach(t.size) + 6;
        return { left: t.x - r, right: t.x + r, top: t.y - r, bottom: t.y + r };
      }),
    ];
    for (const card of cards) {
      const branch = branchOf(info, card);
      const at = out.get(branch) as Target;
      const spot = beside(at, screen, busy);
      if (!spot) continue;
      out.set(card, { ...spot.target, ...(branch !== card && { anchor: branch }) });
      busy.push(spot.box);
      words.push(spot.box);
    }
  }
  for (const { id, target } of placed) {
    const rest = under(info, id).filter((light) => !out.get(light)?.card);
    if (!narrow) cloud(out, rest, target, { info, screen, words, taken });
    else {
      // Rows of small lights under the name. Where the written-out ones need that room, they
      // gather at the right of the name instead.
      const lights = rest;
      const aside = tight;
      const name = labelBox((info.get(id) as Info).node.label, target, true).right + 8;
      const beyond = Math.min(screen.width / 2 - 48, Math.max(screen.width / 2 - 128, name));
      const wide = aside ? screen.width / 2 - 8 - beyond : screen.width - 96;
      const clear = aside ? Math.min(reach(target.size), spare - 2.5) * 2 : step - reach(target.size) * 2 - 14;
      let gap = aside ? 11 : 17;
      const rows = () => Math.ceil(lights.length / Math.floor(wide / gap));
      while (gap > (aside ? 5 : 8) && rows() * gap * 0.8 > clear) gap -= 1;
      const across = Math.floor(wide / gap);
      const left = aside ? beyond : target.x + reach(target.size) + 8;
      const first = aside ? target.y - ((rows() - 1) * gap * 0.8) / 2 : target.y + reach(target.size) + 2;
      lights.forEach((below, j) => {
        out.set(below, {
          ...plain,
          x: left + (j % across) * gap,
          y: first + Math.floor(j / across) * gap * 0.8,
          z: 0,
          size: Math.min(aside ? 2.5 : 4, gap / 4),
          alpha: 0.9,
          label: null,
          room: 260,
        });
      });
    }
  }
  return out;
}

const base = (narrow: boolean) => (narrow ? 40 : 96);
/** Where the trail's first orb sits, from the top left, as graph.css lays it out. */
const TRAIL = { x: 32, y: 30 };

/** One branch opened: it takes the middle and its children unfold around it with room to read. */
function opened(info: ReadonlyMap<string, Info>, hub: string, focus: string, screen: Screen): Map<string, Target> {
  const narrow = screen.width < NARROW;
  const out = new Map<string, Target>();
  // What is not in view recedes outwards and dims.
  for (const [id, t] of overview(info, hub, screen)) {
    const away = { x: t.x * 1.45, y: t.y * 1.45, z: -1, size: t.size * 0.6, alpha: 0.1 };
    const gone = { label: null, near: false, feed: false, orbit: false, card: false };
    out.set(id, { ...t, ...away, ...gone });
  }
  // The levels above shrink into the trail along the top; the core is its first step.
  const steps: string[] = [];
  for (let at = info.get(focus)?.parent; at; at = info.get(at)?.parent) steps.unshift(at);
  steps.forEach((id, i) => {
    out.set(id, {
      ...plain,
      x: -screen.width / 2 + TRAIL.x + Math.min(i, narrow ? 1 : i) * (narrow ? 80 : 170),
      y: -screen.height / 2 + TRAIL.y,
      z: 0,
      size: i ? 5 : 11,
      alpha: i ? 0 : 1,
      label: null,
      room: 0,
      near: false,
      pinned: true,
      loose: true,
    });
  });
  const centre = { x: 0, y: narrow ? -screen.height / 2 + 104 : 34 };
  const size = narrow ? 24 : 44;
  out.set(focus, {
    ...plain,
    ...centre,
    z: 0.4,
    size,
    alpha: 1,
    label: 'below',
    room: narrow ? 330 : 440,
    loose: true,
  });

  const kids = (info.get(focus) as Info).children;
  const written = new Set(
    kids
      .flatMap((id) => {
        const mark = (info.get(id) as Info).mark;
        return mark && !mark.repeat ? [{ id, order: mark.order, always: mark.group === 'p0' }] : [];
      })
      .sort((a, b) => a.order - b.order)
      .filter((k, i) => i < CARD_LIMIT || k.always)
      .map((k) => k.id),
  );
  const ring = !narrow && kids.length <= 8;
  const rows = narrow ? kids.length : Math.ceil(kids.length / 2);
  // The top band belongs to the core in its corner.
  const top = narrow ? centre.y + 72 : -screen.height / 2 + 100;
  const bottom = screen.height / 2 - 30;
  // A row with a written-out node is taller; the others share what is left.
  const perRow = narrow ? 1 : 2;
  const tall = Array.from({ length: rows }, (_, r) =>
    kids.slice(r * perRow, (r + 1) * perRow).some((id) => written.has(id)),
  );
  const high = narrow ? 50 : 64;
  const talls = tall.filter(Boolean).length;
  const short = Math.min(narrow ? 46 : 54, (bottom - top - talls * high) / Math.max(rows - talls, 1));
  const heights = tall.map((t) => (t ? high : short));
  const total = heights.reduce((sum, h) => sum + h, 0);
  // A phone's column starts under the node; the camera centres what results.
  let edge = narrow ? top : (top + bottom - total) / 2;
  const middles = heights.map((h) => (edge += h) - h / 2);
  kids.forEach((id, i) => {
    let x: number;
    let y: number;
    let label: LabelSide;
    const z = 0.45;
    if (narrow) {
      x = -screen.width / 2 + 66 + (i % 2) * 14;
      y = middles[i] as number;
      label = 'right';
    } else if (ring) {
      const angle = -Math.PI / 2 + ((i + 0.5) / kids.length) * Math.PI * 2;
      x = Math.cos(angle) * Math.min(screen.width * 0.2, 290);
      y = centre.y + Math.sin(angle) * Math.min(screen.height * 0.3, 240);
      label = x < 0 ? 'left' : 'right';
    } else {
      // Two facing arcs of one oval, filled from the top so that the first ones are read first.
      const east = i % 2 === 1;
      const row = Math.floor(i / 2);
      const turn = ((middles[row] as number) - (top + bottom) / 2) / ((bottom - top) / 2 + 16);
      x = (east ? 1 : -1) * Math.min(screen.width * 0.22, 320) * Math.sqrt(1 - turn * turn);
      y = middles[row] as number;
      label = east ? 'right' : 'left';
    }
    const card = written.has(id);
    // Between tall rows a crowded branch has no room left for plain names: they show on hover.
    const squeezed = !card && !ring && talls > 0 && short < 19;
    const loud = card || !written.size;
    out.set(id, {
      ...plain,
      x,
      y,
      z,
      size: squeezed ? 4 : (z > 0.2 ? 15 : 12) * (narrow ? 0.7 : 1) * (card ? 1.3 : loud ? 1 : 0.8),
      alpha: loud ? 1 : 0.55,
      label: LABEL_DEPTH >= 1 && i < LABEL_LIMIT && !squeezed ? label : null,
      ...(card && { card }),
      room: Math.min(card ? CARD_WIDTH : 430, label === 'left' ? screen.width / 2 + x - 30 : screen.width / 2 - x - 30),
      feed: true,
      delay: 0.12 + Math.min(i, 30) * 0.028,
    });
    // Its own descendants cluster on the side facing the middle, clear of its name.
    under(info, id).forEach((below, j) => {
      out.set(below, {
        ...plain,
        x: x + (label === 'left' ? 1 : -1) * ((narrow ? 22 : 30) + 13 * (j % 4)),
        y: y + ((Math.floor(j / 4) % 3) - 0.5) * 13 + (j % 2) * 5,
        z,
        size: narrow ? 4 : 5.5,
        alpha: 0.8,
        label: null,
        room: 260,
        delay: 0.3,
      });
    });
  });
  return out;
}

/** Where everything goes. A focus that is gone shows the whole map. */
export function arrange(info: ReadonlyMap<string, Info>, focus: string, screen: Screen): Map<string, Target> {
  const hub = [...info.values()].find((i) => i.parent === null)?.node.id;
  if (!hub) return new Map();
  const at = info.get(focus);
  return !at || focus === hub ? overview(info, hub, screen) : opened(info, hub, focus, screen);
}

/** Where an opened branch and what is in it are, and the room each needs, for the camera. */
export function branchSpots(
  info: ReadonlyMap<string, Info>,
  focus: string,
  targets: ReadonlyMap<string, Target>,
  narrow: boolean,
): Spot[] {
  const entry = info.get(focus);
  if (!entry || entry.parent === null) return [];
  return [focus, ...entry.children].flatMap((id) => {
    const t = targets.get(id);
    if (!t) return [];
    const r = reach(t.size);
    const spot = { x: t.x, y: t.y, left: r, right: r, top: r, bottom: r };
    if (!t.label) return [spot];
    const wide = t.card ? t.room : Math.min(t.room, wordsWide((info.get(id) as Info).node.label, narrow));
    if (t.label === 'left') return [{ ...spot, left: r + 3 + wide }];
    if (t.label === 'right') return [{ ...spot, right: r + 3 + wide }];
    // Words above or below sit centred on their light.
    const half = Math.max(r, wide / 2);
    return [{ ...spot, left: half, right: half, [t.label === 'above' ? 'top' : 'bottom']: r + 28 }];
  });
}
