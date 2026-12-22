import type { PreparedItem } from '../../../shared/types';
import { SendNote } from './SendNote';
import { dispatch, useDraft, useEntries } from './store';
import { MAX_TEXT, time, type Subject } from './text';
import type { Send } from './types';

interface Props {
  subject: Subject;
  prepared: PreparedItem;
  send: Send;
  /** A question in the same panel is the main action. */
  quiet?: boolean;
}

/** One exact action, with its text if it has one. Only the button approves it; Enter just adds a line. */
export function Approval({ subject, prepared: { action, draft, draftId, approved = [] }, send, quiet }: Props) {
  // A new action or draft starts afresh, so words typed for the last one are never approved for this one.
  const key = `approve:${JSON.stringify([subject, action, draft])}`;
  const [value, setValue] = useDraft(key, draft);
  const entries = useEntries().filter((e) => e.key === key);
  const entry = entries.at(-1);
  const text = value.trim();
  // An approval counts as given once it is stored, before the page hears about it from the server.
  const given =
    approved.findLast((a) => (a.text ?? '').trim() === text) ??
    entries.findLast((e) => e.status === 'sent' && (e.message.text ?? '') === text);
  const other = !given && approved.findLast((a) => a.current);
  const tooLong = text.length > MAX_TEXT;
  const ready = action && !given && !tooLong && (text || !draft) && entry?.status !== 'sending';

  function approve() {
    const message = {
      type: 'approve',
      ...subject,
      action,
      ...(draftId && { draftId }),
      ...(text && { text }),
    } as const;
    void dispatch({ key, message, send });
  }

  return (
    <section className="section">
      <h3>Waiting for your approval</h3>
      <p className="text">{action ?? 'Jarvis has not said what this text is for, so it cannot be approved yet.'}</p>
      {draft && (
        <textarea
          className="composer__box"
          aria-label="Draft text"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
      )}
      {tooLong && (
        <p className="callout" role="status">
          This text has {text.length} characters. An approval can carry {MAX_TEXT} at most, so shorten it first.
        </p>
      )}
      <div className="row">
        <button
          type="button"
          className={quiet ? 'button' : 'button button--primary'}
          disabled={!ready}
          onClick={approve}
        >
          {draft ? 'Approve this action and text' : 'Approve this action'}
        </button>
      </div>
      {other && <p className="note note--sent">You approved another wording of this at {time(other.at)}.</p>}
      {given ? <p className="note note--sent">You approved this at {time(given.at)}.</p> : <SendNote entry={entry} />}
    </section>
  );
}
