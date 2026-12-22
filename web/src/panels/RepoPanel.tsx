import type { ReactNode } from 'react';
import type { Snapshot, TreeNode } from '../../../shared/types';
import { Facts } from './Facts';
import { NodeList } from './NodeList';
import { SafeLink } from './SafeLink';
import { TellBox } from './TellPanel';
import type { Send } from './types';

interface Props {
  node: TreeNode;
  snapshot: Snapshot;
  send: Send;
  onSelect(id: string): void;
  mic?: ReactNode;
}

/** A repository, and also any other node: what it holds, and a note to Jarvis about it. */
export function RepoPanel({ onSelect, ...props }: Props) {
  const { node, snapshot } = props;
  const { kind, url, meta } = node;
  return (
    <div className="panel">
      <Facts
        rows={[
          ['PR', kind === 'repo' ? (meta?.mrStatus ?? 'none') : undefined],
          ['PR link', meta?.mrUrl && <SafeLink url={meta.mrUrl}>Open PR</SafeLink>],
          ['Link', url && <SafeLink url={url}>{url}</SafeLink>],
          ['Current step', meta?.step],
          ['Items', meta?.count],
          ['Minutes', meta?.mins],
        ]}
      />
      <NodeList
        title="Inside"
        nodes={snapshot.nodes.filter((n) => n.parentId === node.id && n.kind !== 'group')}
        empty="Nothing under this."
        onSelect={onSelect}
      />
      <TellBox {...props} />
    </div>
  );
}
