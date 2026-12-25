import { useEffect, useId, useRef, type KeyboardEvent, type Ref } from 'react';
import { MAX_OTHER } from './logic';

/** The counter shows once this few characters are left. */
const NEAR = 50;

interface Props {
  /** The choice itself, which takes focus back when the field closes. */
  ref: Ref<HTMLElement>;
  multi: boolean;
  open: boolean;
  /** Its number key. */
  number: number;
  value: string;
  busy: boolean;
  /** Whether what is written can be sent. */
  ready: boolean;
  onToggle(): void;
  onChange(text: string): void;
  onSend(): void;
}

/** The last choice on a card: an answer in the user's own words, typed right under it. */
export function OtherAnswer(props: Props) {
  const { ref, multi, open, number, value, busy, ready, onToggle, onChange, onSend } = props;
  const field = useRef<HTMLInputElement>(null);
  const id = useId();
  const { length } = value.trim();
  useEffect(() => {
    if (open) field.current?.focus();
  }, [open]);

  function onKeyDown(event: KeyboardEvent) {
    // While an input method is composing, Enter is its own.
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!event.repeat && !busy) onSend();
  }

  const body = (
    <>
      <span className="option__body">Other</span>
      {number <= 9 && (
        <kbd className="deck__key" aria-hidden="true">
          {number}
        </kbd>
      )}
    </>
  );
  return (
    <>
      {multi ? (
        <label className="option">
          <input
            ref={ref as Ref<HTMLInputElement>}
            type="checkbox"
            checked={open}
            disabled={busy}
            onChange={onToggle}
          />
          {body}
        </label>
      ) : (
        <button
          ref={ref as Ref<HTMLButtonElement>}
          type="button"
          className="option deck__choice"
          aria-expanded={open}
          disabled={busy}
          onClick={onToggle}
        >
          {body}
        </button>
      )}
      {open && (
        <div className="deck__other">
          <input
            ref={field}
            type="text"
            className="composer__box deck__own"
            aria-label="Your own answer"
            aria-describedby={id}
            placeholder="Type your own answer…"
            aria-invalid={length > MAX_OTHER}
            autoComplete="off"
            enterKeyHint="send"
            value={value}
            readOnly={busy}
            onKeyDown={onKeyDown}
            onChange={(event) => onChange(event.target.value)}
          />
          <button type="button" className="button button--primary" disabled={busy || !ready} onClick={onSend}>
            Send
          </button>
          <span className="deck__count dim small" id={id}>
            {length >= MAX_OTHER - NEAR && `${length} of ${MAX_OTHER} characters`}
          </span>
        </div>
      )}
    </>
  );
}
