import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import './deck.css';
import { OtherAnswer } from './OtherAnswer';
import {
  buildAnswer,
  buildOther,
  cardKey,
  deckState,
  optionForKey,
  otherForKey,
  progress,
  type Card,
  type DeckAnswer,
  type DeckOption,
} from './logic';

interface ExtraProps {
  card: Card;
  render: DeckProps['renderExtra'];
  busy: boolean;
  onSubmit(card: Card, answer: () => Promise<void>): Promise<void>;
}
const Extra = ({ card, render, busy, onSubmit }: ExtraProps) =>
  render?.(card, { busy, submit: (answer) => void onSubmit(card, answer) });

/** How what the host shows on a card answers it: with the deck's own guards, and on to the next card. */
export interface Turn {
  busy: boolean;
  /** Runs one answer at a time. Resolving removes the card; rejecting keeps it and shows why. */
  submit(answer: () => Promise<void>): void;
}

export interface DeckProps {
  /** Open, unanswered cards. Leaving one out removes it from the deck. */
  cards: readonly Card[];
  /** Resolves once the answer is stored; rejects to keep the card and show why. */
  onAnswer(card: Card, answer: DeckAnswer): Promise<void>;
  onClose(): void;
  /** Anything else the host shows on a card, below the answers. */
  renderExtra?(card: Card, turn: Turn): ReactNode;
  title?: string;
  /** The longest note `onAnswer` accepts. */
  maxNote?: number;
}

/** How long a card that has just appeared ignores answers, so that input meant for the last one cannot land on it. */
export const SETTLE_MS = 600;
const acts = (key: string) => key === 'Enter' || key === ' ' || key === 's' || key === 'S' || /^[1-9]$/.test(key);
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
  /** The card whose own-words field is open. */
  const [writing, setWriting] = useState<string>();
  const otherChoice = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ key: string; words: string }>();
  const sending = useRef(false);
  const body = useRef<HTMLDivElement>(null);
  const onScreen = useRef({ name: '', since: 0 });

  const left = cards.filter((c) => !answered.has(cardKey(c)));
  const { current: next, skipped: waiting } = deckState(left, skipped);
  // The card shown stays until it is answered or skipped, whatever arrives in the meantime.
  const [held, setHeld] = useState<Card>();
  if (!held && next) setHeld(next);
  const card = held ?? next;
  const live = card && left.find((c) => cardKey(c) === cardKey(card));
  // While sending, the host may drop the card before its promise resolves.
  const gone = card && !live && !busy ? (left.some((c) => c.id === card.id) ? 'reworded' : 'withdrawn') : undefined;
  const current = gone ? undefined : (live ?? card);
  const key = current && cardKey(current);
  const name = card ? `${gone ?? ''}${cardKey(card)}` : 'end';
  const settled = () => Date.now() - onScreen.current.since >= SETTLE_MS;

  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  if (cards.some((c) => !seen.has(c.id))) setSeen(new Set([...seen, ...cards.map((c) => c.id)]));
  const { at, of } = progress(seen.size, left.length, waiting);

  useLayoutEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  // A new card starts at its question, never on a button that a key could press.
  useLayoutEffect(() => {
    onScreen.current = { name, since: Date.now() };
    heading.current?.focus();
  }, [name]);
  // Stops stray input ahead of React, so it covers whatever the host puts on the card too.
  useEffect(() => {
    const area = body.current;
    if (!area) return undefined;
    let press: { name: string; early: boolean } | undefined;
    const block = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    const down = () => (press = { name: onScreen.current.name, early: !settled() });
    const click = (event: MouseEvent) => {
      // A key's click has no press of its own.
      const from = event.detail > 0 ? press : undefined;
      press = undefined;
      const stray = from && (from.early || from.name !== onScreen.current.name);
      if (!settled() || event.detail > 1 || stray) block(event);
    };
    const keys = (event: globalThis.KeyboardEvent) => {
      if (event.target && !typing(event.target) && acts(event.key) && (event.repeat || !settled())) block(event);
    };
    area.addEventListener('pointerdown', down, true);
    area.addEventListener('click', click, true);
    area.addEventListener('keydown', keys, true);
    return () => {
      area.removeEventListener('pointerdown', down, true);
      area.removeEventListener('click', click, true);
      area.removeEventListener('keydown', keys, true);
    };
  }, []);

  const close = () => dialog.current?.close();
  const picked = (key && picks[key]) || [];
  const note = (key && notes[key]) || '';
  const multi = current?.kind === 'multi';
  const custom = current?.kind === 'custom';
  const open = key !== undefined && writing === key;

  function send(card: Card, ids: readonly string[]) {
    const answer = buildAnswer(card, ids, notes[cardKey(card)]);
    if (answer) void submit(card, () => onAnswer(card, answer));
  }

  function sendOther(card: Card) {
    const answer = buildOther(card, picked, note);
    if (answer) void submit(card, () => onAnswer(card, answer));
  }

  function closeOther() {
    setWriting(undefined);
    otherChoice.current?.focus();
  }

  function toggleOther(card: Card) {
    const of_ = cardKey(card);
    if (open) return closeOther();
    // The field and the note box take turns with the same words, so nothing written is ever out of sight.
    if (note) setNotes({ ...notes, [of_]: note.replace(/\s+/g, ' ') });
    setWriting(of_);
  }

  async function submit(card: Card, answer: () => Promise<void>) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setFailure(undefined);
    try {
      await answer();
      setAnswered((before) => new Set([...before, cardKey(card)]));
      setHeld(undefined);
    } catch (error) {
      setFailure({ key: cardKey(card), words: error instanceof Error ? error.message : String(error) });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  function choose(card: Card, option: DeckOption) {
    if (card.kind !== 'multi') return send(card, [option.id]);
    const of_ = cardKey(card);
    setPicks((all) => {
      const before = all[of_] ?? [];
      const next = before.includes(option.id) ? before.filter((id) => id !== option.id) : [...before, option.id];
      return { ...all, [of_]: next };
    });
  }

  function skip() {
    if (!current || sending.current) return;
    setSkipped(new Set([...skipped, current.id]));
    setHeld(undefined);
  }

  function onKeyDown(event: KeyboardEvent) {
    // While an input method is composing, Escape is its own.
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      // Closes this only, not something open behind it.
      event.stopPropagation();
      event.preventDefault();
      return open ? closeOther() : close();
    }
    const modified = event.ctrlKey || event.metaKey || event.altKey;
    // A held key must not answer the cards that follow.
    if (!current || busy || modified || event.repeat || !settled() || typing(event.target)) return;
    if (event.key === 's' || event.key === 'S') {
      event.preventDefault();
      return skip();
    }
    const option = optionForKey(current, event.key);
    if (option) {
      event.preventDefault();
      choose(current, option);
    } else if (otherForKey(current, event.key)) {
      event.preventDefault();
      toggleOther(current);
    }
  }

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
        <div className="modal__body" ref={body}>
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
                        onClick={() => choose(current, option)}
                      >
                        {body}
                        {hint}
                      </button>
                    );
                  })}
                  <OtherAnswer
                    ref={otherChoice}
                    multi={multi}
                    open={open}
                    number={current.options.length + 1}
                    value={note}
                    busy={busy}
                    ready={Boolean(buildOther(current, picked, note))}
                    onToggle={() => toggleOther(current)}
                    onChange={(text) => setNotes({ ...notes, [key]: text })}
                    onSend={() => sendOther(current)}
                  />
                </div>
              )}
              {custom ? (
                <Extra card={current} render={renderExtra} busy={busy} onSubmit={submit} />
              ) : open ? null : (
                <textarea
                  className="composer__box"
                  aria-label={current.options ? 'Note (optional)' : 'Your answer'}
                  placeholder={current.options ? 'Note (optional), sent with your answer' : 'Your answer…'}
                  maxLength={maxNote}
                  value={note}
                  onChange={(event) => setNotes({ ...notes, [key]: event.target.value })}
                />
              )}
              <div className="row">
                {((multi && !open) || (!current.options && !custom)) && (
                  <button
                    type="button"
                    className="button button--primary"
                    disabled={busy || !buildAnswer(current, picked, note)}
                    onClick={() => send(current, picked)}
                  >
                    Send answer
                  </button>
                )}
                <button type="button" className="button" disabled={busy} onClick={skip}>
                  {custom ? 'Next card' : 'Skip for now'}
                </button>
                <span className="deck__keys dim small">
                  {current.options ? '1–9 choose · ' : ''}
                  {custom ? 'S next card' : 'S skip'} · Esc close
                </span>
              </div>
              {failure?.key === key && (
                <p className="callout" role="alert">
                  Not sent: {failure.words}
                </p>
              )}
              {!custom && <Extra card={current} render={renderExtra} busy={busy} onSubmit={submit} />}
            </article>
          ) : gone && card ? (
            <div className="deck__card" key={name}>
              <h3 className="deck__question" ref={heading} tabIndex={-1}>
                {gone === 'reworded' ? 'This question was reworded' : 'This question is no longer waiting'}
              </h3>
              <p className="text dim">{card.question}</p>
              <div className="row">
                <button type="button" className="button button--primary" onClick={() => setHeld(undefined)}>
                  Move on
                </button>
              </div>
            </div>
          ) : (
            <div className="deck__card" key={name}>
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
