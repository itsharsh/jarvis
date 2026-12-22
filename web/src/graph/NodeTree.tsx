// The same map as a plain nested list: for the keyboard, for screen readers, and for browsers without WebGL.
import { shortTitle, STATUS_LOOK } from './model';
import type { Info } from './scene';

export function NodeTree({
  info,
  id,
  selectedId,
  onPick,
}: {
  info: ReadonlyMap<string, Info>;
  id: string;
  selectedId: string | null;
  onPick(id: string): void;
}) {
  const entry = info.get(id);
  if (!entry) return null;
  const { node, children } = entry;
  const word = node.status === 'none' ? '' : STATUS_LOOK[node.status].word;
  return (
    <li>
      <button type="button" aria-current={node.id === selectedId || undefined} onClick={() => onPick(node.id)}>
        {[node.ticketKey ?? node.itemId, shortTitle(node)].filter(Boolean).join(' ')}
        {word && <span className="jg-count"> {word}</span>}
      </button>
      {children.length > 0 && (
        <ul>
          {children.map((child) => (
            <NodeTree key={child} info={info} id={child} selectedId={selectedId} onPick={onPick} />
          ))}
        </ul>
      )}
    </li>
  );
}
