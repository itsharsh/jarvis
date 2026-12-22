import type { TreeNode } from '../../../shared/types';
import { SafeLink } from './SafeLink';

function detail({ kind, status, meta }: TreeNode): string {
  if (kind === 'repo') return `PR: ${meta?.mrStatus ?? 'none'}`;
  return [meta?.prio, meta?.mins && `${meta.mins} min`, status !== 'none' && status].filter(Boolean).join(' · ');
}

interface Props {
  title: string;
  nodes: TreeNode[];
  empty: string;
  onSelect(id: string): void;
}

export function NodeList({ title, nodes, empty, onSelect }: Props) {
  return (
    <section className="section">
      <h3>{title}</h3>
      {nodes.length === 0 && <p className="empty">{empty}</p>}
      <ul className="list">
        {nodes.map((node) => (
          <li className="card" key={node.id}>
            <button type="button" className="card__link" onClick={() => onSelect(node.id)}>
              {node.label}
            </button>
            <span className="dim small">
              {detail(node)} {node.meta?.mrUrl && <SafeLink url={node.meta.mrUrl}>Open PR</SafeLink>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
