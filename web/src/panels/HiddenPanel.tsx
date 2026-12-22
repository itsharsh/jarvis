import type { HiddenTicket } from '../../../shared/types';
import { SafeLink } from './SafeLink';
import { SidePanel } from './SidePanel';

interface Props {
  tickets: HiddenTicket[];
  onClose(): void;
}

/** The tickets the map leaves out. */
export function HiddenPanel({ tickets, onClose }: Props) {
  return (
    <SidePanel kind="Tickets" title={`${tickets.length} not in this sprint`} onClose={onClose}>
      <ul className="list" aria-label="Tickets not in this sprint">
        {tickets.map(({ key, title, status, url }) => (
          <li className="card" key={key}>
            <span>{title}</span>
            <span className="dim small">
              <span className="mono">{url ? <SafeLink url={url}>{key}</SafeLink> : key}</span> · {status || 'Unknown'}
            </span>
          </li>
        ))}
      </ul>
    </SidePanel>
  );
}
