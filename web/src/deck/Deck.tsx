import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import './deck.css';
import {
  buildAnswer,
  cardKey,
  deckState,
  optionForKey,
  progress,
  type Card,
  type DeckAnswer,
  type DeckOption,
} from './logic';

export interface DeckProps {
  /** Open, unanswered cards. Leaving one out removes it from the deck. */
  cards: readonly Card[];
  /** Resolves once the answer is stored; rejects to keep the card and show why. */
  onAnswer(card: Card, answer: DeckAnswer): Promise<void>;
  onClose(): void;
  /** Anything else the host shows on a card, below the answers. */
  renderExtra?(card: Card): ReactNode;
  title?: string;
  /** The longest note `onAnswer` accepts. */
  maxNote?: number;
}

const stillness = () => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
/** A key typed into a box is text, not a shortcut. */
const typing = (target: EventTarget) =>
  target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && target.type === 'text');

/**
 * One question at a time, in the browser's own modal, which keeps focus inside and gives it back.
 * Skips and notes last until it is closed.
 */
export function Deck({ cards, onAnswer, onClose, renderExtra, title = 'Quick decisions', maxNote = 4000 }: DeckProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [picks, setPicks] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ key: string; words: string }>();
  const sending = useRef(false);

  const left = cards.filter((c) => !answered.has(cardKey(c)));
  const { current, skipped: waiting } = deckState(left, skipped);
  const key = current && cardKey(current);

  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  if (cards.some((c) => !seen.has(c.id))) setSeen(new Set([...seen, ...cards.map((c) => c.id)]));
  const { at, of } = progress(seen.size, left.length, waiting);

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  // A new card starts at its question, never on a button that a key could press.
  useEffect(() => heading.current?.focus(), [key]);

  const close = () => dialog.current?.close();
  const picked = (key && picks[key]) || [];
  const note = (key && notes[key]) || '';
  const multi = current?.kind === 'multi';

  async function send(card: Card, ids: readonly string[]) {
    const answer = buildAnswer(card, ids, notes[cardKey(card)]);
    if (!answer || sending.current) return;
    sending.current = true;
    setBusy(true);
    setFailure(undefined);
    try {
      await onAnswer(card, answer);
      setAnswered((before) => new Set([...before, cardKey(card)]));
    } catch (error) {
      setFailure({ key: cardKey(card), words: error instanceof Error ? error.message : String(error) });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  function choose(card: Card, option: DeckOption) {
    if (card.kind !== 'multi') return void send(card, [option.id]);
    const of_ = cardKey(card);
    setPicks((all) => {
      const before = all[of_] ?? [];
      const next = before.includes(option.id) ? before.filter((id) => id !== option.id) : [...before, option.id];
      return { ...all, [of_]: next };
    });
  }

  function skip() {
    if (current && !sending.current) setSkipped(new Set([...skipped, current.id]));
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      // Closes this only, not something open behind it.
      event.stopPropagation();
      event.preventDefault();
      return close();
    }
    const modified = event.ctrlKey || event.metaKey || event.altKey;
    // A held key must not answer the cards that follow.
    if (!current || busy || modified || event.repeat || typing(event.target)) return;
    if (event.key === 's' || event.key === 'S') {
      event.preventDefault();
      return skip();
    }
    const option = optionForKey(current, event.key);
    if (option) {
      event.preventDefault();
      choose(current, option);
    }
  }

  /** The second click of a double click would answer the next card. */
  const once = (event: MouseEvent, run: () => void) => event.detail <= 1 && run();

  return (
    <dialog
      className="modal deck"
      ref={dialog}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => event.target === dialog.current && close()}
      onKeyDown={onKeyDown}
    >
      <div className="modal__box">
        <header className="deck__head">
          <h2 className="deck__title" id={titleId}>
            {title}
          </h2>
          {current && (
            <span className="deck__progress" role="status">
              {at} of {of}
            </span>
          )}
          <button type="button" className="button deck__close" aria-label="Close" onClick={close}>
            ✕
          </button>
        </header>
        <div className="modal__body">
          {current && key ? (
            <article className="deck__card" key={key} data-motion={stillness() ? undefined : 'slide'}>
              {current.about && <p className="dim small text">{current.about}</p>}
              <h3 className="deck__question" ref={heading} tabIndex={-1}>
                {current.question}
              </h3>
              {current.context && <p className="text dim">{current.context}</p>}
              {current.options && (
                <div className="options" role="group" aria-label="Answers">
                  {current.options.map((option, i) => {
                    const body = (
                      <span className="option__body">
                        <span>
                          {option.label}
                          {option.recommended && <span className="badge">Recommended</span>}
                        </span>
                        {option.detail && <span className="dim small text">{option.detail}</span>}
                      </span>
                    );
                    const hint = i < 9 && (
                      <kbd className="deck__key" aria-hidden="true">
                        {i + 1}
                      </kbd>
                    );
                    return multi ? (
                      <label className="option" key={option.id}>
                        <input
                          type="checkbox"
                          checked={picked.includes(option.id)}
                          disabled={busy}
                          onChange={() => choose(current, option)}
                        />
                        {body}
                        {hint}
                      </label>
                    ) : (
                      <button
                        type="button"
                        className="option deck__choice"
                        key={option.id}
                        disabled={busy}
                        onClick={(event) => once(event, () => choose(current, option))}
                      >
                        {body}
                        {hint}
                      </button>
                    );
                  })}
                </div>
              )}
              <textarea
                className="composer__box"
                aria-label={current.options ? 'Note (optional)' : 'Your answer'}
                placeholder={current.options ? 'Note (optional), sent with your answer' : 'Your answer…'}
                maxLength={maxNote}
                value={note}
                onChange={(event) => setNotes({ ...notes, [key]: event.target.value })}
              />
              <div className="row">
                {(multi || !current.options) && (
                  <button
                    type="button"
                    className="button button--primary"
                    disabled={busy || !buildAnswer(current, picked, note)}
                    onClick={(event) => once(event, () => void send(current, picked))}
                  >
                    Send answer
                  </button>
                )}
                <button type="button" className="button" disabled={busy} onClick={(event) => once(event, skip)}>
                  Skip for now
                </button>
                <span className="deck__keys dim small">{current.options ? '1–9 choose · ' : ''}S skip · Esc close</span>
              </div>
              {failure?.key === key && (
                <p className="callout" role="alert">
                  Not sent: {failure.words}
                </p>
              )}
              {renderExtra?.(current)}
            </article>
          ) : (
            <div className="deck__card">
              <h3 className="deck__question" ref={heading} tabIndex={-1}>
                {waiting ? `Only skipped cards are left (${waiting})` : 'Nothing left to decide'}
              </h3>
              <div className="row">
                {waiting > 0 && (
                  <button type="button" className="button button--primary" onClick={() => setSkipped(new Set())}>
                    Go through them again
                  </button>
                )}
                <button type="button" className="button" onClick={close}>
                  Done for now
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}
