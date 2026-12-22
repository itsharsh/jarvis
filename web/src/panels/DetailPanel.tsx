import type { ReactNode } from 'react';
import type { NodeKind, Snapshot, TreeNode } from '../../../shared/types';
import { AgentPanel } from './AgentPanel';
import { ClosePanel } from './ClosePanel';
import { FollowupPanel } from './FollowupPanel';
import { BoardNotice, Freshness, type Refresh } from './Freshness';
import { GroupPanel } from './GroupPanel';
import { ItemPanel } from './ItemPanel';
import { RepoPanel } from './RepoPanel';
import { Problems } from './SendNote';
import { SidePanel } from './SidePanel';
import { TicketPanel } from './TicketPanel';
import type { Send } from './types';

export interface DetailPanelProps {
  node: TreeNode;
  snapshot: Snapshot;
  send: Send;
  refresh: Refresh;
  /** It closed while the panel was open: it can be read, but no longer answered. */
  gone?: boolean;
  onSelect(id: string): void;
  onClose(): void;
  mic?: ReactNode;
  side?: 'left' | 'right';
}

const kinds: Record<NodeKind, string> = {
  hub: 'Hub',
  unblocks: 'Quick unblocks',
  product: 'Product',
  vertical: 'Vertical',
  ticket: 'Ticket',
  repo: 'Repository',
  agent: 'Agent',
  shell: 'Shell',
  item: 'Item',
  group: 'Finished work',
  sessions: 'Sessions',
  session: 'Old session',
  followups: 'Follow-ups',
  followup: 'Follow-up',
};

function body(props: DetailPanelProps): ReactNode {
  switch (props.node.kind) {
    case 'item':
      return <ItemPanel {...props} />;
    case 'ticket':
      return <TicketPanel {...props} />;
    case 'agent':
    case 'shell':
      return <AgentPanel {...props} />;
    case 'session':
      return <ClosePanel {...props} />;
    case 'followup':
      return <FollowupPanel {...props} />;
    case 'group':
      return <GroupPanel node={props.node} />;
    default:
      return <RepoPanel {...props} />;
  }
}

export function DetailPanel(props: DetailPanelProps) {
  const { node, snapshot, refresh, gone = false, onClose, side } = props;
  return (
    <SidePanel kind={kinds[node.kind]} title={node.label} focusKey={node.id} onClose={onClose} side={side}>
      <div className="panel" key={node.id}>
        <Problems snapshot={snapshot} />
        <Freshness node={node} snapshot={snapshot} />
        {node.fromBoard && <BoardNotice snapshot={snapshot} refresh={refresh} />}
        {gone && (
          <p className="callout" role="status">
            {node.kind === 'followup'
              ? 'You are no longer waiting on this. It left the list after you opened it here.'
              : 'This item is no longer open. It closed after you opened it here, so there is nothing left to answer.'}
          </p>
        )}
        {/* Always here, so what was typed stays when the item closes. */}
        <fieldset className="panel__body" disabled={gone}>
          {body(props)}
        </fieldset>
      </div>
    </SidePanel>
  );
}
