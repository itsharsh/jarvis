import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { SendNote } from './SendNote';
import { dispatch, useLatest } from './store';
import type { Send } from './types';

const ITEM = { button: 'Mark as done', ask: 'Tell Jarvis this item is done?', yes: 'Yes, it is done' };

interface Props {
  itemId: string;
  closing: boolean;
  send: Send;
  words?: typeof ITEM;
}

export function MarkDone({ itemId, closing, send, words = ITEM }: Props) {
  const key = `done:${itemId}`;
  const entry = useLatest(key);
  const [confirming, setConfirming] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);

  useEffect(() => {
    if (confirming) cancel.current?.focus();
    else if (wasConfirming.current) opener.current?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);

  if (closing) {
    return (
      <p className="callout" role="status">
        Closing: waiting for the data to confirm it.
      </p>
    );
  }

  function confirm() {
    setConfirming(false);
    void dispatch({ key, message: { type: 'done', itemId }, send });
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    event.preventDefault(); // closes this step, not the panel
    setConfirming(false);
  }

  return (
    <div className="section">
      {confirming ? (
        <div className="card" role="group" aria-label={`Confirm: ${words.button}`} onKeyDown={onKeyDown}>
          <p>{words.ask}</p>
          <div className="row">
            <button type="button" className="button button--confirm" onClick={confirm}>
              {words.yes}
            </button>
            <button type="button" className="button" ref={cancel} onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="row">
          <button
            type="button"
            className="button"
            ref={opener}
            disabled={entry?.status === 'sending' || entry?.status === 'sent'}
            onClick={() => setConfirming(true)}
          >
            {words.button}
          </button>
        </div>
      )}
      <SendNote entry={entry} />
    </div>
  );
}
