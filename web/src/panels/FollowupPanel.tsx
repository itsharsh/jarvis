import { useState } from 'react';
import type { Followup, Snapshot, TreeNode } from '../../../shared/types';
import { useNow } from '../hooks/useNow';
import { ago } from '../summary';
import { Facts } from './Facts';
import { MarkDone } from './MarkDone';
import { SafeLink } from './SafeLink';
import { ClickHint } from './SendNote';
import type { Send } from './types';

interface Props {
  node: TreeNode;
  snapshot: Snapshot;
  send: Send;
  onSelect(id: string): void;
}

const TYPES: Record<Followup['type'], string> = {
  approval: 'Approval',
  reply: 'Reply',
  review: 'Review',
  other: 'Other',
};
const LET_GO = {
  button: 'Got it, no longer waiting',
  ask: 'Tell Jarvis you are no longer waiting for this?',
  yes: 'Yes, stop waiting',
};

/** A reminder to copy. The page never sends anything to anyone. */
function Nudge({ text }: { text: string }) {
  const [said, setSaid] = useState('Nothing is sent from here: copy it and send it yourself.');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setSaid('Copied for you to send. Nothing was sent.');
    } catch {
      setSaid('Could not copy. Select the text above and copy it yourself.');
    }
  };
  return (
    <div className="section">
      <p className="quote text">{text}</p>
      <div className="row">
        <button type="button" className="button" onClick={() => void copy()}>
          Copy reminder
        </button>
      </div>
      <p className="dim small" role="status">
        {said}
      </p>
    </div>
  );
}

export function FollowupPanel({ node, snapshot, send, onSelect }: Props) {
  const now = useNow(20_000);
  const { followup, ticket: key, remind } = node.meta ?? {};
  if (!followup) return null;
  const { type, waitingFor, since, age, checkedAt, about, nudge } = followup;
  const ticket = snapshot.nodes.find((n) => n.kind === 'ticket' && n.ticketKey === key);
  const merge = type === 'approval' || type === 'review';

  return (
    <div className="panel">
      <p className="glance">
        <span className="tag">{TYPES[type]}</span>
        <span className={remind ? 'lamp lamp--waiting' : 'lamp lamp--idle'}>
          {remind ? 'Reminder due' : 'Waiting on others'}
        </span>
      </p>
      {about && <p className="quote text">{about}</p>}
      <Facts
        rows={[
          ['Waiting for', waitingFor],
          ['Since', since && `${new Date(since).toLocaleDateString([], { day: 'numeric', month: 'short' })} · ${age}`],
          ['Last checked', checkedAt ? ago(checkedAt, now) : 'Not known'],
          [
            'Ticket',
            key && ticket ? (
              <button type="button" className="card__link" onClick={() => onSelect(ticket.id)}>
                {key}
              </button>
            ) : (
              key
            ),
          ],
        ]}
      />
      {node.url && (
        <p>
          <SafeLink url={node.url}>{merge ? 'Open the pull request' : 'Open the link'}</SafeLink>
        </p>
      )}
      {nudge && <Nudge text={nudge} />}
      <MarkDone itemId={node.itemId ?? node.id} closing={false} send={send} words={LET_GO} />
      <ClickHint />
    </div>
  );
}
