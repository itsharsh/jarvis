import type { ReactNode } from 'react';
import type { Snapshot, TreeNode } from '../../../shared/types';
import { Facts } from './Facts';
import { TellBox } from './TellPanel';
import { time } from './text';
import type { Send } from './types';

export interface AgentPanelProps {
  node: TreeNode;
  snapshot: Snapshot;
  send: Send;
  mic?: ReactNode;
}

export function AgentPanel(props: AgentPanelProps) {
  const { status, meta } = props.node;
  return (
    <div className="panel">
      <Facts
        rows={[
          ['Status', <span className={`lamp lamp--${status}`}>{status === 'none' ? 'Unknown' : status}</span>],
          ['Current step', meta?.step ?? 'Not reported'],
          ['Model', <span className="mono">{meta?.model ?? 'Not reported'}</span>],
          ['Tokens', meta?.tokens?.toLocaleString('en-US') ?? 'Not reported'],
          ['Started', meta?.startedAt && time(meta.startedAt)],
          ['Ended', meta?.endedAt && time(meta.endedAt)],
        ]}
      />
      <TellBox {...props} />
    </div>
  );
}
