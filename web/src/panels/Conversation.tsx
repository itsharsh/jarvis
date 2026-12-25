import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import type { Snapshot } from '../../../shared/types';
import { Composer } from './Composer';
import { ClickHint, Problems } from './SendNote';
import { SidePanel } from './SidePanel';
import { dispatch, drafts, retry, useEntries, type Entry } from './store';
import { describe, time } from './text';
import type { Send } from './types';

export interface ConversationProps {
  snapshot: Snapshot;
  send: Send;
  onClose(): void;
  mic?: ReactNode;
}

interface Line {
  key: string;
  at: string;
  mine: boolean;
  text: string;
  note?: string;
  failed?: Entry;
}

const draftKey = 'conversation';
const localStatus = { sending: 'Sending…', sent: 'Sent', failed: 'Failed' } as const;

/** Stored messages and replies from the snapshot, plus what this page sent that is not stored yet. */
function lines(snapshot: Snapshot, entries: readonly Entry[]): Line[] {
  const stored = new Set(snapshot.sent.map((s) => s.id));
  const answered = new Set(snapshot.replies.map((r) => r.inReplyTo));
  return [
    ...snapshot.sent.map((sent) => ({
      key: sent.id,
      at: sent.at,
      mine: true,
      text: describe(sent, snapshot),
      note: answered.has(sent.id) ? 'Sent' : 'Sent · waiting for Jarvis',
    })),
    ...entries
      .filter((entry) => !entry.storedId || !stored.has(entry.storedId))
      .map((entry) => ({
        key: entry.id,
        at: entry.at,
        mine: true,
        text: describe(entry.message, snapshot),
        note: localStatus[entry.status],
        ...(entry.status === 'failed' && { failed: entry }),
      })),
    ...snapshot.replies.map((r) => ({ key: r.id, at: r.at, mine: false, text: r.text })),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

function Failure({ entry }: { entry: Entry }) {
  return (
    <span className="note note--failed">
      Failed: {entry.error}
      {/* A publish carries the words on its card, which may have changed since this was sent. */}
      {entry.message.target ? (
        <span>Publish it again from its card.</span>
      ) : (
        <button type="button" className="button" onClick={() => void retry(entry.id)}>
          Retry
        </button>
      )}
    </span>
  );
}

export function Conversation({ snapshot, send, onClose, mic }: ConversationProps) {
  const all = lines(snapshot, useEntries());

  const end = useRef<HTMLDivElement>(null);
  // Keep the newest message in view as messages arrive.
  useEffect(() => {
    const body = end.current?.closest('.side-panel__body');
    if (body) body.scrollTop = body.scrollHeight;
  }, [all.length]);

  function post(text: string) {
    // The list keeps the text (with Retry), so the box is free for the next one.
    drafts.set(draftKey, '');
    void dispatch({ key: draftKey, message: { type: 'message', text }, send });
  }

  return (
    <SidePanel kind="Conversation" title="Jarvis" onClose={onClose}>
      <div className="panel">
        <Problems snapshot={snapshot} />
        {all.length === 0 && <p className="empty">Nothing sent yet. Write below; replies from Jarvis appear here.</p>}
        <ul className="list" aria-label="Conversation" aria-live="polite">
          {all.map((line) => (
            <li className={line.mine ? 'card card--mine' : 'card card--reply'} key={line.key}>
              <span className="dim small">
                {line.mine ? 'You' : 'Jarvis'} · {time(line.at)}
              </span>
              <span className="text">{line.text}</span>
              {line.failed ? <Failure entry={line.failed} /> : line.note && <span className="note">{line.note}</span>}
            </li>
          ))}
        </ul>
        <div className="dock" ref={end}>
          <Composer draftKey={draftKey} label="Message Jarvis" submitLabel="Send" onSubmit={post} mic={mic} />
          <ClickHint />
        </div>
      </div>
    </SidePanel>
  );
}
