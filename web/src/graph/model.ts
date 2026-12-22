// Pure helpers about the tree itself: repair, lineage, status wording and keyboard moves.
import type { Status, TreeNode } from '../../../shared/types';

export interface StatusLook {
  glyph: string;
  word: string;
}

/** Every status has its own shape and word, so none depends on colour alone. */
export const STATUS_LOOK: Record<Status, StatusLook> = {
  live: { glyph: '▶', word: 'live' },
  waiting: { glyph: '‖', word: 'waiting' },
  idle: { glyph: '○', word: 'idle' },
  finished: { glyph: '✓', word: 'finished' },
  failed: { glyph: '✕', word: 'failed' },
  closing: { glyph: '⇥', word: 'closing' },
  none: { glyph: '', word: '' },
};

export const PRODUCT_COLOURS = 8;

/**
 * Makes any node list a single tree under the hub: duplicate ids are dropped, and nodes whose
 * parent is missing (or loops back on itself) hang from the hub. Returns [] without a hub.
 */
export function toTree(nodes: readonly TreeNode[]): TreeNode[] {
  const byId = new Map<string, TreeNode>();
  for (const node of nodes) if (!byId.has(node.id)) byId.set(node.id, node);
  const hub = [...byId.values()].find((n) => n.kind === 'hub');
  if (!hub) return [];
  const rooted = new Set<string>([hub.id]);
  const fixed = new Map<string, TreeNode>();
  for (const node of byId.values()) {
    if (node === hub) continue;
    const seen = new Set<string>();
    let current: TreeNode | undefined = node;
    while (current && !rooted.has(current.id) && !seen.has(current.id)) {
      seen.add(current.id);
      current = current.parentId === null ? undefined : byId.get(current.parentId);
    }
    if (current && rooted.has(current.id)) for (const id of seen) rooted.add(id);
    else {
      fixed.set(node.id, { ...node, parentId: hub.id });
      rooted.add(node.id);
    }
  }
  return [{ ...hub, parentId: null }, ...[...byId.values()].filter((n) => n !== hub).map((n) => fixed.get(n.id) ?? n)];
}

/** The node and everything between it and the hub. */
export function lineage(byId: ReadonlyMap<string, TreeNode>, id: string): string[] {
  const path: string[] = [];
  let current = byId.get(id);
  while (current && !path.includes(current.id)) {
    path.push(current.id);
    current = current.parentId === null ? undefined : byId.get(current.parentId);
  }
  return path;
}

/**
 * The lit set for a hovered or selected node: its path to the hub. The same tracker item can sit
 * both under Quick unblocks and under its ticket, so both of its paths light up.
 */
export function highlighted(nodes: readonly TreeNode[], id: string | null): Set<string> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const node = id === null ? undefined : byId.get(id);
  if (!node) return new Set();
  const twins = node.itemId ? nodes.filter((n) => n.itemId === node.itemId) : [node];
  return new Set(twins.flatMap((n) => lineage(byId, n.id)));
}

/** Product number (1 to 8) for every node under a product. */
export function productColours(nodes: readonly TreeNode[]): Map<string, number> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const order = new Map(nodes.filter((n) => n.kind === 'product').map((n, i) => [n.id, (i % PRODUCT_COLOURS) + 1]));
  const colours = new Map<string, number>();
  for (const node of nodes) {
    const product = lineage(byId, node.id).find((id) => order.has(id));
    if (product) colours.set(node.id, order.get(product) as number);
  }
  return colours;
}

export type MoveKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'Home';

/** Arrow keys walk the tree: up and down between siblings, left to the parent, right to the first child. */
export function move(nodes: readonly TreeNode[], from: string, key: MoveKey): string {
  const node = nodes.find((n) => n.id === from);
  if (!node) return from;
  if (key === 'Home') return nodes.find((n) => n.parentId === null)?.id ?? from;
  if (key === 'ArrowLeft') return node.parentId ?? from;
  if (key === 'ArrowRight') return nodes.find((n) => n.parentId === from)?.id ?? from;
  const siblings = nodes.filter((n) => n.parentId === node.parentId);
  const step = key === 'ArrowUp' ? -1 : 1;
  return siblings[(siblings.indexOf(node) + step + siblings.length) % siblings.length]?.id ?? from;
}

export const isMoveKey = (key: string): key is MoveKey =>
  ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home'].includes(key);

/** A ticket's label without a leading repeat of its key. */
export function shortTitle(node: Pick<TreeNode, 'label' | 'ticketKey'>): string {
  const key = node.ticketKey;
  if (!key || !node.label.startsWith(key)) return node.label;
  return node.label.slice(key.length).replace(/^[\s:·—–-]+/, '') || node.label;
}
