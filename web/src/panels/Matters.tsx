import type { Snapshot, TreeNode } from '../../../shared/types';
import { marks, today } from '../graph/importance';
import { Facts } from './Facts';

interface Props {
  node: TreeNode;
  snapshot: Snapshot;
  onSelect?(id: string): void;
}

/** Why this stands out on the map, in full: the lines there may be cut short. */
export function Matters({ node, snapshot, onSelect }: Props) {
  const mark = marks(snapshot.nodes, today()).get(node.id);
  const { meta } = node;
  const why = mark?.why ?? meta?.why;
  const key = meta?.ticket;
  const ticket = snapshot.nodes.find((n) => n.kind === 'ticket' && n.ticketKey === key && n.id !== node.id);
  return (
    <Facts
      rows={[
        ['Priority', mark && (mark.alike > 1 ? `${mark.reason} · ${mark.alike} alerts like this` : mark.reason)],
        // Without a reason of its own the why is the question, already quoted.
        ['Why it matters', why === meta?.ask ? undefined : why],
        ['Due', meta?.due],
        [
          'Ticket',
          key && ticket && onSelect ? (
            <button type="button" className="card__link" onClick={() => onSelect(ticket.id)}>
              {key}
            </button>
          ) : (
            key
          ),
        ],
      ]}
    />
  );
}
