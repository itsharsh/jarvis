// What to do first, in one list, so nothing has to be searched for on the map.
import type { ClosingSession, Snapshot, TreeNode } from '../../shared/types';
import { limitOf, lines, marks, resting, today, type Group } from './graph/importance';

export interface Need {
  /** The node to open. */
  id: string;
  title: string;
  detail: string;
}

export interface NeedGroup {
  title: string;
  /** Always in view. */
  first: Need[];
  /** Behind a button. */
  more: Need[];
}

const TITLES: [Group, string][] = [
  ['p0', 'P0'],
  ['quick', 'Quick unblocks'],
  ['p1', 'P1'],
  ['rest', 'Everything else'],
];

const undecided = ({ items }: ClosingSession) => items.filter((i) => !i.decision);
/** Not closed, and not just waiting for Jarvis to finish its check. */
const openSessions = (closing: ClosingSession[] = []) =>
  closing.filter((s) => !s.closed && (s.state !== 'checking' || s.review));
const counts = (n: TreeNode | undefined) => (n?.kind === 'item' || n?.kind === 'ticket') && n.status === 'waiting';

/** Answers and clicks that wait for the user; a decided session still needs the click that closes it. */
export const needsYou = ({ nodes, closing }: Pick<Snapshot, 'nodes' | 'closing'>): number =>
  nodes.filter(counts).length + openSessions(closing).reduce((sum, s) => sum + (undecided(s).length || 1), 0);

function sessionNeed(session: ClosingSession): Need {
  const open = undecided(session);
  const next = open[0] && (open[0].question ?? open[0].title);
  return {
    id: `close:${session.id}`,
    title: session.title,
    detail: next
      ? `${open.length} to decide. ${open.length > 1 ? 'First: ' : ''}${next}`
      : session.state === 'ready'
        ? 'All decided. Ready to close'
        : 'All decided. Open it to have it checked, then close it',
  };
}

/** Every P0, then the first few of each other kind with the others behind them. */
export function startHere({ nodes, closing }: Pick<Snapshot, 'nodes' | 'closing'>, now = today()): NeedGroup[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const all = [...marks(nodes, now)].sort(([, a], [, b]) => a.order - b.order);
  // A ticket and the item it takes its importance from are one row: the item, unless only the ticket waits.
  const byTicket = new Set(all.flatMap(([id, m]) => (m.from !== id && counts(byId.get(id)) ? [m.from] : [])));
  const marked = all.filter(([id, m]) => counts(byId.get(id)) || (m.from === id && !byTicket.has(id)));
  // The sessions nearest to being closed come first.
  const sessions = openSessions(closing).sort((a, b) => undecided(a).length - undecided(b).length);
  return TITLES.flatMap(([group, title]) => {
    const rows = marked
      .filter(([, mark]) => mark.group === group)
      .map(([id, mark]) => {
        const node = byId.get(id);
        const key = node?.itemId ?? node?.ticketKey;
        const like = mark.alike > 1 && !mark.repeat && `${mark.alike} alerts like this`;
        const detail = [key, lines(mark)[0], like].filter(Boolean).join(' · ');
        return {
          id,
          title: node?.label ?? id,
          detail,
          repeat: mark.repeat && !counts(node),
          last: Boolean(node && resting(node)),
        };
      });
    const need = ({ id, title: name, detail }: Need): Need => ({ id, title: name, detail });
    const list = [
      ...rows.filter((r) => !r.repeat && !r.last).map(need),
      ...(group === 'rest' ? sessions.map(sessionNeed) : []),
      ...rows.filter((r) => !r.repeat && r.last).map(need),
    ];
    // An alert is named once; its repeats stay behind the button, unless one waits for an answer.
    const repeats = rows.filter((r) => r.repeat).map(need);
    const limit = limitOf(group);
    const more = [...list.slice(limit), ...repeats];
    return list.length + more.length ? [{ title, first: list.slice(0, limit), more }] : [];
  });
}
