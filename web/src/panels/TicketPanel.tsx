import type { ReactNode } from 'react';
import type { Snapshot, TreeNode } from '../../../shared/types';
import { Facts } from './Facts';
import { Matters } from './Matters';
import { NodeList } from './NodeList';
import { Prepared } from './Prepared';
import { SafeLink } from './SafeLink';
import { ClickHint, Thread } from './SendNote';
import { StartButton } from './StartButton';
import { usd } from '../summary';
import type { Send } from './types';

export interface TicketPanelProps {
  node: TreeNode;
  snapshot: Snapshot;
  send: Send;
  onSelect(id: string): void;
  mic?: ReactNode;
}

export function TicketPanel({ node, snapshot, send, onSelect, mic }: TicketPanelProps) {
  const key = node.ticketKey ?? node.label;
  const children = snapshot.nodes.filter((n) => n.parentId === node.id);
  return (
    <div className="panel">
      <Facts
        rows={[
          ['Key', <span className="mono">{key}</span>],
          ['Title', node.label],
          ['Status', node.meta?.ticketStatus ?? 'Unknown'],
          [
            'Spent',
            `About ${usd(node.meta?.spent ?? 0)} of $${snapshot.spend.ticketLimit}, an estimate for its agents`,
          ],
          ['Link', node.url ? <SafeLink url={node.url}>{node.url}</SafeLink> : 'No link'],
        ]}
      />
      <Matters node={node} snapshot={snapshot} />
      <Thread snapshot={snapshot} about={{ ticketKey: key, itemId: key }} />
      <Prepared
        subject={{ ticketKey: key }}
        snapshot={snapshot}
        send={send}
        mic={mic}
        empty="No questions from Jarvis about this ticket."
      />
      <NodeList
        title="Repositories"
        nodes={children.filter((n) => n.kind === 'repo')}
        empty="No repositories yet."
        onSelect={onSelect}
      />
      <NodeList
        title="Open items"
        nodes={children.filter((n) => n.kind === 'item')}
        empty="No open items."
        onSelect={onSelect}
      />
      <NodeList
        title="On the Action board"
        nodes={snapshot.nodes.filter((n) => node.meta?.related?.includes(n.id))}
        empty="Nothing on the board about this."
        onSelect={onSelect}
      />
      <StartButton
        actionKey={`start:${key}`}
        message={{ type: 'start', ticketKey: key }}
        send={send}
        primary={!snapshot.prepared.some((p) => p.itemId === key)}
        blocked={node.meta?.blocked ?? snapshot.spend.blocked}
      />
      <ClickHint />
    </div>
  );
}
