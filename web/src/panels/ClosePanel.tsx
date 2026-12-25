import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { ClosingItem, ClosingSession, InboxMessage, Snapshot, TreeNode } from '../../../shared/types';
import { Composer } from './Composer';
import { SendNote } from './SendNote';
import { dispatch, useDraft, useLatest } from './store';
import { ticks, toggled } from './text';
import type { Send } from './types';

export interface ClosePanelProps {
  node: TreeNode;
  snapshot: Snapshot;
  send: Send;
  mic?: ReactNode;
}

const MOVE = 'move';
const DROP = 'drop';
/** An item's own options are kept apart from "move" and "drop", whatever their ids are. */
const own = (id: string) => `option:${id}`;

/** An item has one step for each question about it. */
const keyOf = ({ itemId, questionId }: ClosingItem) => (questionId ? `${itemId}:${questionId}` : itemId);
const partsOf = (item: ClosingItem, items: readonly ClosingItem[]) => items.filter((i) => i.itemId === item.itemId);

/** The draft that stands for a decision already made: a list of ids for a `multi` question. */
const picked = ({ decision, kind }: ClosingItem) => {
  if (!decision) return undefined;
  if (decision.choice !== 'option') return decision.choice;
  const ids = decision.optionIds ?? (decision.optionId ? [decision.optionId] : []);
  return kind === 'multi' ? JSON.stringify(ids) : own(decision.optionId ?? '');
};

/** What was decided about an item, in a few words. */
export function chosen({ decision, options }: ClosingItem): string {
  if (!decision) return 'Not decided';
  const label =
    decision.choice === MOVE
      ? 'Move to a ticket or the Action board'
      : decision.choice === DROP
        ? 'Drop it'
        : decision.approved
          ? 'Publish this text'
          : (decision.optionIds ?? [decision.optionId ?? ''])
              .map((id) => options?.find((o) => o.id === id)?.label ?? id)
              .join(', ');
  return [label, decision.note].filter(Boolean).join(' · ');
}

/** Stands in for the map node of a session that was closed. */
export function closedSessionNode(snapshot: Snapshot | null, open: string | null): TreeNode | undefined {
  const session = snapshot?.closing?.find((s) => s.closed && `close:${s.id}` === open);
  return (
    session && {
      id: `close:${session.id}`,
      kind: 'session',
      label: session.title,
      parentId: 'sessions',
      status: 'none',
      dimmed: false,
    }
  );
}

/** The undecided items in order, with the skipped ones at the end. */
export function queue(items: readonly ClosingItem[], skipped: readonly string[]): ClosingItem[] {
  const open = items.filter((i) => !i.decision);
  const later = skipped.flatMap((id) => open.find((i) => keyOf(i) === id) ?? []);
  return [...open.filter((i) => !skipped.includes(keyOf(i))), ...later];
}

interface ItemProps {
  item: ClosingItem;
  send: Send;
  mic?: ReactNode;
  onSaved(): void;
}

/** One item: its question, the choices and a note. */
function Decide({ item, send, mic, onSaved }: ItemProps) {
  const choiceKey = `close:${keyOf(item)}:choice`;
  const noteKey = `close:${keyOf(item)}:note`;
  const sendKey = `close:${keyOf(item)}`;
  const [choice, setChoice] = useDraft(choiceKey, picked(item));
  const entry = useLatest(sendKey);
  const { options = [], decision } = item;

  if (decision?.result || decision?.approved)
    return (
      <div className="section">
        <p className="text">You decided: {chosen(item)}</p>
        {decision.result && <p className="callout">Already done: {decision.result}</p>}
      </div>
    );

  const choices = [
    ...options.map((o) => ({ value: own(o.id), ...o, approval: Boolean(item.action) })),
    { value: MOVE, label: 'Move to a ticket or the Action board', detail: undefined, recommended: false },
    { value: DROP, label: 'Drop it', detail: undefined, recommended: false },
  ];

  const multi = item.kind === 'multi';
  const ticked = multi ? ticks(choice ?? '') : [];
  const isPicked = (value: string) => choice === value || ticked.some((id) => own(id) === value);
  const chosenOne = choices.some((c) => isPicked(c.value));
  /** A question without options is answered in words. */
  const inWords = Boolean(item.question) && !options.length;

  function save(text: string) {
    const about = { itemId: item.itemId, ...(text && { text }) };
    const message: InboxMessage =
      choice === MOVE || choice === DROP
        ? { type: choice, ...about }
        : {
            type: 'decision',
            ...about,
            ...(chosenOne && (multi ? { optionIds: ticked } : { optionId: choice.slice(own('').length) })),
            ...(item.questionId && { questionId: item.questionId }),
          };
    void dispatch({ key: sendKey, message, send, draftKeys: [noteKey, choiceKey] }).then(onSaved);
  }

  return (
    <div className="section">
      {item.context && <p className="text dim">{item.context}</p>}
      <fieldset className="options">
        <legend className="text">{item.question ?? 'Question being prepared'}</legend>
        {choices.map((c) => (
          <label className="option" key={c.value}>
            <input
              type={multi && 'id' in c ? 'checkbox' : 'radio'}
              name={choiceKey}
              checked={isPicked(c.value)}
              onChange={() => setChoice(multi && 'id' in c ? toggled(ticked, c.id) : c.value)}
            />
            <span className="option__body">
              <span>
                {c.label}
                {c.recommended && <span className="badge">Recommended</span>}
              </span>
              {c.detail && <span className="dim small text">{c.detail}</span>}
              {'approval' in c && c.approval && <span className="dim small">This will need your approval</span>}
            </span>
          </label>
        ))}
      </fieldset>
      <Composer
        draftKey={noteKey}
        label={inWords ? 'Your answer or note' : 'Note (optional)'}
        submitLabel="Save and continue"
        onSubmit={save}
        allowEmpty={chosenOne}
        busy={entry?.status === 'sending' || (!chosenOne && !inWords)}
        mic={mic}
      />
      <SendNote entry={entry?.status === 'sent' ? undefined : entry} />
    </div>
  );
}

function Steps({ session, send, mic }: { session: ClosingSession; send: Send; mic?: ReactNode }) {
  const { items } = session;
  const [skipped, setSkipped] = useState<string[]>([]);
  /** An item the user went back to; otherwise the next undecided one shows. */
  const [viewing, setViewing] = useState<string | null>(null);
  const item = items.find((i) => keyOf(i) === viewing) ?? queue(items, skipped)[0];
  const index = item ? items.indexOf(item) : items.length;
  const heading = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);
  const shown = item ? keyOf(item) : '';
  const parts = item ? partsOf(item, items) : [];

  // A new step takes the focus, so that it is read out; opening the panel keeps it on the title.
  useEffect(() => {
    if (first.current) first.current = false;
    else heading.current?.focus();
  }, [shown]);

  const previous = items[index - 1];
  const back = previous && (
    <button type="button" className="button" onClick={() => setViewing(keyOf(previous))}>
      Back
    </button>
  );

  if (!item) return <Summary session={session} send={send} heading={heading} onChange={setViewing} />;

  return (
    <>
      <p className="glance">
        <span className="tag">
          {index + 1} of {items.length}
        </span>
        {parts.length > 1 && (
          <span className="dim small">
            Question {parts.indexOf(item) + 1} of {parts.length} about this
          </span>
        )}
        {item.decision && <span className="dim small">Answered</span>}
      </p>
      <h3 ref={heading} tabIndex={-1}>
        {item.title}
      </h3>
      <Decide key={keyOf(item)} item={item} send={send} mic={mic} onSaved={() => setViewing(null)} />
      <div className="row">
        {back}
        {item.decision ? (
          <button type="button" className="button" onClick={() => setViewing(null)}>
            Continue
          </button>
        ) : (
          <button
            type="button"
            className="button"
            onClick={() => {
              setViewing(null);
              setSkipped((list) => [...list.filter((id) => id !== keyOf(item)), keyOf(item)]);
            }}
          >
            Skip for now
          </button>
        )}
      </div>
    </>
  );
}

interface SummaryProps {
  session: ClosingSession;
  send: Send;
  heading: RefObject<HTMLHeadingElement | null>;
  onChange(key: string): void;
}

/** Every decision in one line, the check for unfinished work, then one button to close. */
function Summary({ session, send, heading, onChange }: SummaryProps) {
  const { id, items, state, check, summary, review } = session;
  const [anyway, setAnyway] = useState(false);
  // A changed answer makes a new request.
  const reviewKey = `review:${id}:${Math.max(0, ...items.map((i) => i.decision?.at ?? 0))}`;
  const asked = useLatest(reviewKey);
  const closing = useLatest(`close:session:${id}`);

  useEffect(() => {
    if (review && !asked) void dispatch({ key: reviewKey, message: { type: 'review', sessionId: id }, send });
  }, [review, asked, reviewKey, id, send]);

  const close = () =>
    void dispatch({
      key: `close:session:${id}`,
      message: { type: 'close', sessionId: id, ...(check && !check.ok && { anyway: true }) },
      send,
    });
  const found =
    state !== 'ready'
      ? 'Checking for uncommitted or unpushed work'
      : check?.ok
        ? 'Check passed: no uncommitted or unpushed work'
        : 'The check found unfinished work';

  return (
    <>
      <h3 ref={heading} tabIndex={-1}>
        All decided
      </h3>
      <ul className="list" aria-label="Decisions">
        {items.map((i) => (
          <li className="card" key={keyOf(i)}>
            <span>{i.title}</span>
            {partsOf(i, items).length > 1 && <span className="small text">{i.question}</span>}
            <span className="dim small text">{chosen(i)}</span>
            {!i.decision?.result && !i.decision?.approved && (
              <button
                type="button"
                className="button"
                aria-label={`Change ${i.title}${partsOf(i, items).length > 1 ? `: ${i.question}` : ''}`}
                onClick={() => onChange(keyOf(i))}
              >
                Change
              </button>
            )}
          </li>
        ))}
      </ul>
      {summary?.map((line) => (
        <p className="text small" key={line}>
          {line}
        </p>
      ))}
      <p className={check && !check.ok ? 'callout' : 'text'} role="status">
        {found}
      </p>
      {check && check.notes.length > 0 && (
        <ul className="list" aria-label="Check notes">
          {check.notes.map((note) => (
            <li className="text small" key={note}>
              {note}
            </li>
          ))}
        </ul>
      )}
      <SendNote entry={asked?.status === 'failed' ? asked : undefined} />
      {state === 'ready' && check && (
        <>
          {!check.ok && (
            <label className="option">
              <input type="checkbox" checked={anyway} onChange={(e) => setAnyway(e.target.checked)} />
              <span className="option__body">Close anyway, with what is listed above left as it is</span>
            </label>
          )}
          <button
            type="button"
            className="button button--primary"
            disabled={(!check.ok && !anyway) || closing?.status === 'sending'}
            onClick={close}
          >
            Close session
          </button>
          <SendNote entry={closing?.status === 'sent' ? undefined : closing} />
        </>
      )}
    </>
  );
}

/** Settling an old session: one decision at a time. */
export function ClosePanel({ node, snapshot, send, mic }: ClosePanelProps) {
  const session = snapshot.closing?.find((s) => `close:${s.id}` === node.id);
  if (!session) return <p className="empty">This session is no longer on the list.</p>;
  if (session.closed)
    return (
      <p className="text" role="status">
        Session closed. It has left the map.
      </p>
    );
  return <Steps session={session} send={send} mic={mic} />;
}
