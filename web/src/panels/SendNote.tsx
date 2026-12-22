import type { InboxMessage, Snapshot } from '../../../shared/types';
import { retry, type Entry } from './store';
import { describe, time } from './text';

/** What happened to the last click. It never says the work itself is done. */
export function SendNote({ entry }: { entry: Entry | undefined }) {
  const failed = entry?.status === 'failed';
  const tone = failed ? ' note--failed' : entry?.status === 'sent' ? ' note--sent' : '';
  return (
    <div className={`note${tone}`} role={failed ? 'alert' : 'status'}>
      {entry?.status === 'sending' && 'Sending to Jarvis…'}
      {entry?.status === 'sent' && 'Sent to Jarvis. Some actions may still need confirming in the Claude session.'}
      {entry && failed && (
        <>
          <span>Not sent: {entry.error}</span>
          <button type="button" className="button" onClick={() => void retry(entry.id)}>
            Retry
          </button>
        </>
      )}
    </div>
  );
}

type About = Pick<InboxMessage, 'itemId' | 'agentId' | 'ticketKey'>;
const SUBJECTS = ['itemId', 'agentId', 'ticketKey'] as const;

/** Replies about one thing, and the last message about it that has no reply yet. */
export function Thread({ snapshot, about }: { snapshot: Snapshot; about: About }) {
  const matches = (x: About) => SUBJECTS.some((k) => about[k] && x[k] === about[k]);
  const answered = new Set(snapshot.replies.map((r) => r.inReplyTo));
  const sent = snapshot.sent.filter(matches);
  const last = sent.at(-1);
  const replies = snapshot.replies.filter((r) => matches(r) || sent.some((s) => s.id === r.inReplyTo));
  return (
    <>
      {replies.map((reply) => (
        <p className="card card--reply" key={reply.id}>
          <span className="dim small">Jarvis · {time(reply.at)}</span>
          <span className="text">{reply.text}</span>
        </p>
      ))}
      {last && !answered.has(last.id) && (
        <p className="callout">
          Waiting for Jarvis: you sent “{describe(last, snapshot)}” at {time(last.at)}.
        </p>
      )}
    </>
  );
}

export function Problems({ snapshot }: { snapshot: Snapshot }) {
  const { problems } = snapshot;
  if (problems.length === 0) return null;
  return (
    <div className="card card--problem" role="group" aria-label="Problems">
      <strong>This view may be incomplete</strong>
      {problems.map((problem) => (
        <span className="text small" key={problem}>
          {problem}
        </span>
      ))}
    </div>
  );
}

export function ClickHint() {
  return (
    <p className="dim small">
      Buttons here tell Jarvis. Some actions may still need confirming in the Claude session, and this page changes only
      when the data does.
    </p>
  );
}
