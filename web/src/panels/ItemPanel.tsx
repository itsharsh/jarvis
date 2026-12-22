import type { ReactNode } from 'react';
import type { Snapshot, TreeNode } from '../../../shared/types';
import { Facts } from './Facts';
import { MarkDone } from './MarkDone';
import { Matters } from './Matters';
import { Prepared } from './Prepared';
import { ClickHint, Thread } from './SendNote';
import { StartButton } from './StartButton';
import type { Send } from './types';

export interface ItemPanelProps {
  node: TreeNode;
  snapshot: Snapshot;
  send: Send;
  onSelect?(id: string): void;
  mic?: ReactNode;
}

export function ItemPanel({ node, snapshot, send, onSelect, mic }: ItemPanelProps) {
  const itemId = node.itemId ?? node.id;
  const { meta } = node;
  // One main action: answer the question, else approve the draft, else start the work.
  const startFirst = !snapshot.prepared.some((p) => p.itemId === itemId && (p.questions ?? p.action ?? p.draft));

  return (
    <div className="panel">
      {/* The glance line: how urgent, how long, who is held up. */}
      <p className="glance">
        <span className="tag">{meta?.prio ?? 'No priority'}</span>
        <span className="tag">{meta?.mins === undefined ? 'Not estimated' : `${meta.mins} min`}</span>
        <span className={meta?.waiting ? 'lamp lamp--waiting' : 'lamp lamp--idle'}>
          {meta?.waiting ? `${meta.waiting} is waiting` : 'Nobody is waiting'}
        </span>
      </p>
      <Matters node={node} snapshot={snapshot} {...(onSelect && { onSelect })} />
      {meta?.ask && <p className="quote text">{meta.ask}</p>}
      <Thread snapshot={snapshot} about={{ itemId }} />

      <Prepared
        subject={{ itemId }}
        snapshot={snapshot}
        send={send}
        mic={mic}
        empty="Nothing is prepared for this yet. Start the work, or write to Jarvis below."
      />

      <StartButton
        actionKey={`start:${itemId}`}
        message={{ type: 'start', itemId }}
        send={send}
        primary={startFirst}
        blocked={meta?.ticketBlocked ?? snapshot.spend.blocked}
      />
      <MarkDone itemId={itemId} closing={node.status === 'closing'} send={send} />
      <Facts
        rows={[
          ['Asked in', meta?.where],
          ['Next step', meta?.next],
          ['Project', meta?.project],
          ['Note', meta?.note],
        ]}
      />
      <ClickHint />
    </div>
  );
}
