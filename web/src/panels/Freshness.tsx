import { useState } from 'react';
import type { Snapshot, TreeNode } from '../../../shared/types';
import { useNow } from '../hooks/useNow';
import { ago } from '../summary';

export type Refresh = () => Promise<'running' | 'fresh' | 'wait'>;

const LIVE = ['agent', 'shell', 'session'];
const HOUR = 60 * 60_000;

/** When the tickets and pull requests were last checked, which has nothing to do with the board's own time. */
function TicketsChecked({ at, now }: { at: string | undefined; now: number }) {
  if (!at) return <p className="dim small">Not known when Tickets and pull requests were last checked</p>;
  const old = now - Date.parse(at) > HOUR;
  return (
    <p className={old ? 'callout small' : 'dim small'}>
      Tickets and pull requests checked {ago(at, now)}
      {old && '. That is over an hour ago, so the status here may be wrong.'}
    </p>
  );
}

/** How current the panel is. It says "Live" only of what is read all the time. */
export function Freshness({ node, snapshot }: { node: TreeNode; snapshot: Snapshot }) {
  const now = useNow(20_000);
  if (LIVE.includes(node.kind)) return <p className="dim small">Live</p>;
  if (node.kind === 'ticket' || node.kind === 'repo') return <TicketsChecked at={snapshot.ticketsAt} now={now} />;
  if (!node.fromBoard) return null;
  return (
    <p className="dim small" role="status">
      {snapshot.refresh?.running
        ? 'Checking for changes…'
        : snapshot.boardAt && `${snapshot.refresh ? 'Checked' : 'Copied'} ${ago(snapshot.boardAt, now)}`}
    </p>
  );
}

/** Asks for a check, and says so when one ran less than a minute ago. */
export function useTryAgain(refresh: Refresh) {
  const [said, setSaid] = useState('');
  const ask = () =>
    refresh().then(
      (state) => setSaid(state === 'wait' ? 'It ran less than a minute ago. Try again shortly.' : ''),
      () => setSaid('Could not ask for a check.'),
    );
  return { said, ask };
}

export function TryAgain({ snapshot, refresh }: { snapshot: Snapshot; refresh: Refresh }) {
  const { said, ask } = useTryAgain(refresh);
  if (!snapshot.refresh) return null; // nothing is set up to do it
  return (
    <>
      <button type="button" className="button" disabled={snapshot.refresh.running} onClick={() => void ask()}>
        {snapshot.refresh.running ? 'Checking…' : 'Try again'}
      </button>
      <span role="status">{said}</span>
    </>
  );
}

/** Why the board may be out of date. Nothing while it is current. */
export function staleReason({ boardStale, boardAt, refresh }: Snapshot, now: number): string | null {
  if (!boardStale) return null;
  const copied = boardAt ? `It was copied ${ago(boardAt, now)}` : 'It has not been copied yet';
  return refresh?.error ? `${copied}, and the last check failed: ${refresh.error}.` : `${copied}.`;
}

export function BoardNotice({ snapshot, refresh }: { snapshot: Snapshot; refresh: Refresh }) {
  const reason = staleReason(snapshot, useNow(20_000));
  if (!reason) return null;
  return (
    <div className="card card--problem" role="group" aria-label="Board">
      <strong>The board may be out of date</strong>
      <span className="text small">{reason}</span>
      <TryAgain snapshot={snapshot} refresh={refresh} />
    </div>
  );
}
