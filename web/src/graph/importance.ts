// Pure: what on the map matters most, in what order, and the reason to write beside it.
import type { TreeNode } from '../../../shared/types';
import { lineage } from './model';

/** Ranked this high, a thing is important even with no other reason. */
const TOP_RANK = 5;
/** These carry work of their own; a product or a vertical only holds it. */
const RATED = new Set<TreeNode['kind']>(['item', 'ticket', 'agent', 'shell', 'followup']);

export type Group = 'p0' | 'p1' | 'quick' | 'rest';
/** How many of a group stand out at once; a P0 always does. */
export const SHOWN = 3;
export const limitOf = (group: Group) => (group === 'p0' ? Infinity : SHOWN);

export interface Mark {
  group: Group;
  /** Among the first of its group: only these are written out on the map. */
  top: boolean;
  /** Smaller is more important. */
  order: number;
  reason: string;
  /** Overdue or due today: shown strongest. */
  due: boolean;
  why?: string;
  /** Ticket key, else product or branch. */
  relates: string;
  /** The node the importance came from: a ticket takes it from an item. */
  from: string;
  /** Alerts saying the same thing, this one included. */
  alike: number;
  /** A repeat of an alert that is already named: stays on the map without words. */
  repeat: boolean;
}

interface Rating {
  key: [number, number, number];
  reason: string;
}

const over = ({ status }: Pick<TreeNode, 'status'>) => status === 'finished' || status === 'closing';
/** A session that finished its turn; it asks nothing, so it comes after what does. */
export const resting = ({ kind, status }: { kind?: TreeNode['kind']; status: TreeNode['status'] }) =>
  (kind === 'agent' || kind === 'shell') && status === 'waiting';

/** Due today or overdue first, then the board's rank, then the reason. Null for the unimportant. */
export function importance(
  node: Pick<TreeNode, 'status' | 'meta'> & { kind?: TreeNode['kind'] },
  today: string,
): Rating | null {
  const { status, meta = {} } = node;
  if (over(node)) return null;
  const due = meta.due !== undefined && meta.due <= today;
  const [tier, reason] =
    status === 'failed'
      ? [1, 'Failed']
      : meta.blocked
        ? [1, 'Blocked']
        : meta.prio === 'p0' || meta.prio === 'p1'
          ? [2, meta.prio.toUpperCase()]
          : status === 'waiting'
            ? [resting(node) ? 6 : 3, 'Needs your answer']
            : meta.remind
              ? [5, 'Reminder due'] // others have to act, so it comes after what the user has to
              : [4, ''];
  const rank = meta.rank ?? Number.MAX_SAFE_INTEGER;
  if (!due && !reason && rank > TOP_RANK) return null;
  const word = due ? (meta.due === today ? 'Due today' : 'Overdue') : reason || 'Top priority';
  return { key: [due ? 0 : 1, rank, tier], reason: word };
}

const compare = (a: Rating, b: Rating) => a.key[0] - b.key[0] || a.key[1] - b.key[1] || a.key[2] - b.key[2];

function groupOf(byId: ReadonlyMap<string, TreeNode>, { meta, parentId }: TreeNode): Group {
  if (meta?.prio === 'p0') return 'p0';
  if (isQuick(byId, parentId)) return 'quick';
  return meta?.prio === 'p1' ? 'p1' : 'rest';
}

const isQuick = (byId: ReadonlyMap<string, TreeNode>, parentId: string | null) =>
  parentId !== null && byId.get(parentId)?.kind === 'unblocks';

/** Every important node; a ticket takes the highest importance among the items linked to it. */
export function marks(tree: readonly TreeNode[], today: string): Map<string, Mark> {
  const byId = new Map(tree.map((n) => [n.id, n]));
  const rated: { node: TreeNode; from: TreeNode; rating: Rating }[] = [];
  for (const node of tree) {
    if (!RATED.has(node.kind) || over(node)) continue;
    const linked =
      node.kind === 'ticket'
        ? [
            ...tree.filter((n) => n.parentId === node.id && n.kind === 'item'),
            ...(node.meta?.related ?? []).flatMap((id) => byId.get(id) ?? []),
          ].filter((n) => !over(n))
        : [];
    const best = [node, ...linked]
      .flatMap((from) => {
        // Everything filed as quick can be picked, whatever its priority.
        const quick = { key: [1, from.meta?.rank ?? Number.MAX_SAFE_INTEGER, 4] as Rating['key'], reason: 'Quick' };
        const rating = importance(from, today) ?? (isQuick(byId, from.parentId) ? quick : null);
        return rating ? [{ node, from, rating }] : [];
      })
      .sort((a, b) => compare(a.rating, b.rating))[0];
    if (best) rated.push(best);
  }
  const urgent = ({ from }: { from: TreeNode }) => Number(from.meta?.prio !== 'p0');
  rated.sort((a, b) => urgent(a) - urgent(b) || compare(a.rating, b.rating));

  const alike = new Map<string, number>();
  for (const n of tree) if (n.meta?.alike) alike.set(n.meta.alike, (alike.get(n.meta.alike) ?? 0) + 1);
  // The same item may hang in two places; an alert is named once however often it repeats.
  const named = new Map<string, string>();
  const tops: Record<Group, Set<string>> = { p0: new Set(), p1: new Set(), quick: new Set(), rest: new Set() };
  return new Map(
    rated.map(({ node, from, rating }, order) => {
      const alert = from.meta?.alike;
      const first = alert ? named.get(alert) : undefined;
      if (alert && first === undefined) named.set(alert, from.id);
      const repeat = first !== undefined && first !== from.id;
      const group = groupOf(byId, from);
      // A ticket and the item it takes its importance from count as one.
      if (!repeat && tops[group].size < limitOf(group)) tops[group].add(from.id);
      const why = from.meta?.why;
      return [
        node.id,
        {
          order,
          group,
          top: tops[group].has(from.id),
          reason: rating.reason,
          due: rating.key[0] === 0,
          ...(why && { why }),
          relates: relation(byId, from.meta?.ticket ? from : node),
          from: from.id,
          alike: alert ? (alike.get(alert) as number) : 1,
          repeat,
        },
      ];
    }),
  );
}

function relation(byId: ReadonlyMap<string, TreeNode>, node: TreeNode): string {
  const own = node.meta?.ticket ?? node.ticketKey ?? node.meta?.home;
  if (own) return own;
  const branch = byId.get(lineage(byId, node.id).at(-2) ?? '');
  return branch?.label ?? '';
}

/** The second and third line written under an important node. */
export function lines(mark: Mark): [string, string] {
  const more = mark.alike > 1 ? `${mark.alike} alerts like this` : '';
  return [[mark.reason, mark.why].filter(Boolean).join(' · '), [mark.relates, more].filter(Boolean).join(' · ')];
}

/** Today in the viewer's own time zone, as YYYY-MM-DD. */
export const today = () => new Date().toLocaleDateString('en-CA');
