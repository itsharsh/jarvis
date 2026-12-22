import type { Snapshot } from '../../shared/types';
import { needsYou } from './needs';

export interface Summary {
  working: number;
  needsYou: number;
  open: number;
}

export function summarise(snapshot: Snapshot): Summary {
  const { nodes } = snapshot;
  return {
    working: nodes.filter((n) => n.kind === 'agent' && n.status === 'live').length,
    needsYou: needsYou(snapshot),
    // The same count the branches show, so the bar and the map agree.
    open: nodes
      .filter((n) => n.kind === 'product' || n.kind === 'unblocks')
      .reduce((sum, n) => sum + (n.meta?.count ?? 0), 0),
  };
}

export const usd = (amount: number) => `$${amount.toFixed(2)}`;

export function ago(iso: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.floor(hours / 24)} days ago`;
}
