import { useEffect, useState } from 'react';
import type { InboxMessage } from '../../../shared/types';
import { SendNote } from './SendNote';
import { dispatch, useLatest } from './store';
import type { Send } from './types';

/** The server takes a second start for the same thing only after this long. */
const AGAIN_MS = 60_000;

interface Props {
  actionKey: string;
  message: InboxMessage;
  send: Send;
  /** When starting is the thing most likely wanted here. */
  primary?: boolean;
  /** Why work cannot be started now. The server refuses it too. */
  blocked?: string;
}

export function StartButton({ actionKey, message, send, primary, blocked }: Props) {
  const entry = useLatest(actionKey);
  const sentAt = entry?.status === 'sent' ? Date.parse(entry.at) : 0;
  const [waitedFor, setWaitedFor] = useState(0);
  const justSent = sentAt > 0 && waitedFor !== sentAt;

  useEffect(() => {
    if (!justSent) return undefined;
    const timer = setTimeout(() => setWaitedFor(sentAt), sentAt + AGAIN_MS - Date.now());
    return () => clearTimeout(timer);
  }, [justSent, sentAt]);

  return (
    <div className="section">
      <div className="row">
        <button
          type="button"
          className={primary ? 'button button--primary' : 'button'}
          aria-busy={entry?.status === 'sending'}
          disabled={Boolean(blocked) || entry?.status === 'sending' || justSent}
          onClick={() => void dispatch({ key: actionKey, message, send })}
        >
          {entry?.status === 'sent' ? 'Ask to start again' : 'Start work'}
        </button>
      </div>
      {blocked && <p className="callout">{blocked}</p>}
      <SendNote entry={entry} />
    </div>
  );
}
