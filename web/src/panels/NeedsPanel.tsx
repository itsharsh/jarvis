import { useState } from 'react';
import type { Need, NeedGroup } from '../needs';
import { SidePanel } from './SidePanel';

interface Props {
  /** How many answers wait in all. */
  total: number;
  groups: NeedGroup[];
  onSelect(id: string): void;
  onClose(): void;
}

function Group({ group, onSelect }: { group: NeedGroup; onSelect(id: string): void }) {
  const [all, setAll] = useState(false);
  const { title, first, more } = group;
  const shown: Need[] = all ? [...first, ...more] : first;
  return (
    <section className="section">
      <h3>{title}</h3>
      {shown.length > 0 && (
        <ul className="list" aria-label={title}>
          {shown.map(({ id, title: name, detail }) => (
            <li className="card" key={id}>
              <button type="button" className="card__link" onClick={() => onSelect(id)}>
                {name}
              </button>
              <span className="dim small text">{detail}</span>
            </li>
          ))}
        </ul>
      )}
      {more.length > 0 && (
        <button type="button" className="button" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show ${more.length} more`}
        </button>
      )}
    </section>
  );
}

/** What to do first; each row opens where it is answered. */
export function NeedsPanel({ total, groups, onSelect, onClose }: Props) {
  return (
    <SidePanel kind={`${total} need you`} title="Start here" onClose={onClose}>
      {groups.length === 0 && <p className="empty">Nothing needs you right now</p>}
      {groups.map((group) => (
        <Group key={group.title} group={group} onSelect={onSelect} />
      ))}
    </SidePanel>
  );
}
