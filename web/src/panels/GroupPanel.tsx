import type { TreeNode } from '../../../shared/types';
import { time } from './text';

/** The finished agents and shells that one group node stands for, newest first. */
export function GroupPanel({ node }: { node: TreeNode }) {
  const finished = node.finished ?? [];
  return (
    <div className="panel">
      {finished.length === 0 && <p className="empty">Nothing finished to list.</p>}
      <ul className="list" aria-label="Finished work">
        {finished.map((work) => (
          <li className="card" key={work.id}>
            <span>{work.label}</span>
            <span className="dim small">
              <span className={`lamp lamp--${work.status}`}>{work.status}</span>
              {[
                '',
                work.kind,
                work.model,
                work.tokens !== undefined && `${work.tokens.toLocaleString('en-US')} tokens`,
                work.endedAt && `ended ${time(work.endedAt)}`,
              ]
                .filter((part) => part !== false && part !== undefined)
                .join(' · ')}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
