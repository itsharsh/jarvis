import { useId, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import type { InboxMessage, Snapshot } from '../../../shared/types';
import { SETTLE_MS, type Turn } from '../deck';
import { useWhole } from './Approval';
import { dispatch, dispatchOrThrow, useDraft, useLatest } from './store';
import { answerText, decisionOn, MAX_TEXT, time, type DocQuestion, type Subject } from './text';
import type { Send } from './types';

interface Props {
  subject: Subject;
  question: DocQuestion;
  snapshot: Snapshot;
  send: Send;
  /** In the deck: it shows the question and any failure itself, and moves on once sent. */
  turn?: Turn;
}

/**
 * A text to publish on a page elsewhere. Publishing is an approval of the words on screen; every other
 * button is only an answer. It keeps showing the version it opened with, so nothing changes under the cursor.
 */
export function DocUpdate({ subject, question, snapshot, send, turn }: Props) {
  const [shown, setShown] = useState(question);
  const { id: questionId, rev, doc, options = [] } = shown;
  const slot = `${subject.itemId ?? subject.ticketKey}/${questionId}`;
  const key = `answer:${slot}`;
  const [text, setText] = useDraft(`doc:${slot}:${rev}:text`, doc.proposed);
  const [place, setPlace] = useDraft(`doc:${slot}:${rev}:place`, doc.place);
  const box = useWhole(text, true);
  const fieldId = useId();
  const entry = useLatest(key);
  const since = useRef(0);
  useLayoutEffect(() => {
    since.current = Date.now();
  }, [shown]);

  // A send that worked counts at once, before the next update carries it, but only for this wording.
  const stored = entry?.status === 'sent' && entry.message.rev === question.rev ? entry : undefined;
  const answer =
    decisionOn(snapshot, subject, question) ??
    (stored && {
      at: stored.at,
      optionId: stored.message.optionId ?? 'publish',
      text: stored.message.text,
    });
  const answered = Boolean(answer);
  const clicked = useRef(false);
  const status = useRef<HTMLParagraphElement>(null);
  // The button that had the focus is gone. Whoever has moved on is left alone.
  useLayoutEffect(() => {
    if (answered && clicked.current && document.activeElement === document.body) status.current?.focus();
  }, [answered]);

  if (answer)
    return (
      <div className="section">
        {!turn && <p className="text dim">{question.question}</p>}
        <p className="text" role="status" ref={status} tabIndex={-1}>
          Answer sent: {answerText({ optionId: answer.optionId }, question)}
        </p>
        {answer.text && <p className="quote text">{answer.text}</p>}
        <span className="dim small">{time(answer.at)} · Jarvis is on it</span>
      </div>
    );

  const changed = question.rev !== rev;
  const tooLong = text.length > MAX_TEXT;
  const idle = !changed && !turn?.busy && entry?.status !== 'sending';

  // The second click of a double click, or one meant for what was here before.
  function guard(event: MouseEvent) {
    if (event.detail > 1 || Date.now() - since.current < SETTLE_MS) event.stopPropagation();
  }

  function act(optionId: string) {
    const about = { ...subject, questionId, rev };
    const where = place.trim();
    const message: InboxMessage =
      optionId === 'publish'
        ? {
            type: 'approve',
            ...about,
            action: doc.action,
            target: doc.target.url,
            ...(where && { place: where }),
            text,
          }
        : { type: 'decision', ...about, optionId };
    if (turn) turn.submit(() => dispatchOrThrow({ key, message, send }));
    else {
      clicked.current = true;
      void dispatch({ key, message, send });
    }
  }

  return (
    <div className="section">
      {!turn && (
        <>
          <p className="text">{shown.question}</p>
          {shown.context && <p className="text dim">{shown.context}</p>}
        </>
      )}
      <p className="text">
        For {/* The server lets only http and https through. */}
        <a href={doc.target.url} target="_blank" rel="noreferrer">
          {doc.target.title}
        </a>
        <br />
        <span className="dim small">{doc.target.url}</span>
      </p>
      {doc.note && <p className="text dim">{doc.note}</p>}
      {doc.current && (
        <>
          <span className="dim small">On the page now</span>
          <p className="quote text">{doc.current}</p>
        </>
      )}
      <label className="dim small" htmlFor={`${fieldId}text`}>
        Text to publish
      </label>
      <textarea
        ref={box}
        id={`${fieldId}text`}
        className="composer__box"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <label className="dim small" htmlFor={`${fieldId}place`}>
        Where on the page (optional)
      </label>
      <input
        type="text"
        id={`${fieldId}place`}
        className="composer__box composer__line"
        maxLength={300}
        value={place}
        onChange={(event) => setPlace(event.target.value)}
      />
      {tooLong && (
        <p className="callout" role="status">
          This text has {text.length} characters. An approval can carry {MAX_TEXT} at most, so shorten it first.
        </p>
      )}
      {changed && (
        <div className="callout" role="status">
          Jarvis has changed this since you opened it.
          <button type="button" className="button" onClick={() => setShown(question)}>
            Show the new version
          </button>
        </div>
      )}
      <div className="row" onClickCapture={guard}>
        {options.map((o) => (
          <button
            type="button"
            key={o.id}
            className={o.id === 'publish' ? 'button button--primary' : 'button'}
            disabled={!idle || (o.id === 'publish' && (tooLong || !text.trim()))}
            onClick={() => act(o.id)}
          >
            {o.label}
          </button>
        ))}
      </div>
      {/* No Retry: it would send the words of the earlier click, not those on screen. */}
      {!turn && entry?.status === 'failed' && (
        <p className="callout" role="alert">
          Not sent: {entry.error}
        </p>
      )}
    </div>
  );
}
