// Finished work is not part of the map. A live node that failed still is: it needs attention.
import type { TreeNode } from '../../../shared/types';

/** A group only stands for finished work, failed or not, so none is drawn. */
const over = (node: TreeNode) => node.kind === 'group' || (node.kind !== 'hub' && node.status === 'finished');

const SECTIONS = new Set<TreeNode['kind']>(['product', 'vertical']);

/** A branch's own "N open" total, less the finished items and tickets that were under it. */
function discount(node: TreeNode, gone: number): TreeNode {
  if (!gone || !node.meta) return node;
  const { count, note } = node.meta;
  return {
    ...node,
    meta: {
      ...node.meta,
      ...(count !== undefined && { count: Math.max(0, count - gone) }),
      ...(note !== undefined && {
        note: note.replace(/^(\d+) open/, (_, open: string) => `${Math.max(0, Number(open) - gone)} open`),
      }),
    },
  };
}

/**
 * The nodes worth drawing. What hung under a finished node moves up to its nearest unfinished
 * ancestor, and a product or vertical with nothing left is dropped.
 */
export function unfinished(nodes: readonly TreeNode[]): TreeNode[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const above = (id: string | null) => {
    const seen = new Set<string>();
    const path: TreeNode[] = [];
    for (let node = byId.get(id ?? ''); node && !seen.has(node.id); node = byId.get(node.parentId ?? '')) {
      seen.add(node.id);
      path.push(node);
    }
    return path;
  };
  const gone = new Map<string, number>();
  for (const node of nodes) {
    if (!over(node) || (node.kind !== 'item' && node.kind !== 'ticket')) continue;
    for (const { id } of above(node.parentId)) gone.set(id, (gone.get(id) ?? 0) + 1);
  }
  let kept = nodes
    .filter((node) => !over(node))
    .map((node) => {
      const parentId =
        node.parentId === null ? null : (above(node.parentId).find((n) => !over(n))?.id ?? node.parentId);
      return discount({ ...node, parentId }, gone.get(node.id) ?? 0);
    });
  const hadChildren = new Set(nodes.map((node) => node.parentId));
  for (;;) {
    const parents = new Set(kept.map((node) => node.parentId));
    const next = kept.filter((n) => !SECTIONS.has(n.kind) || !hadChildren.has(n.id) || parents.has(n.id));
    if (next.length === kept.length) return kept;
    kept = next;
  }
}
