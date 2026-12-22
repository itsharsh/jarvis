import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { drafts, useDraft, useHeld } from './store';

export interface ComposerProps {
  draftKey: string;
  /** Names the text box. */
  label: string;
  submitLabel: string;
  onSubmit(text: string): void;
  /** A second way to send the same text. */
  secondary?: { label: string; onSubmit(text: string): void };
  /** Allows sending with an empty box, for example when an option is picked. */
  allowEmpty?: boolean;
  busy?: boolean;
  /** Another action is the main one here. */
  quiet?: boolean;
  /** The dictation control. It writes into the box named by drafts.activeKey(), at its cursor. */
  mic?: ReactNode;
}

export function Composer(props: ComposerProps) {
  const { draftKey, label, submitLabel, onSubmit, secondary, allowEmpty, busy, quiet, mic } = props;
  const [value, setValue] = useDraft(draftKey);
  const text = value.trim();
  const held = useHeld(draftKey);
  const canSend = !busy && !held && (Boolean(text) || Boolean(allowEmpty));
  const box = useRef<HTMLTextAreaElement>(null);

  // Dictation changed the text: put the cursor back, and keep the newest words in view.
  useLayoutEffect(() => {
    const at = drafts.takeMove(draftKey);
    const element = box.current;
    if (at === undefined || !element) return;
    element.setSelectionRange(at, at);
    if (at === element.value.length) element.scrollTop = element.scrollHeight;
  }, [draftKey, value]);

  useEffect(() => {
    drafts.setActive(draftKey);
    return () => drafts.release(draftKey);
  }, [draftKey]);

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (canSend) onSubmit(text);
  }

  return (
    <div className="composer">
      <textarea
        ref={box}
        className="composer__box"
        aria-label={label}
        placeholder={`${label}…`}
        title="Enter sends, Shift+Enter adds a line"
        value={value}
        onChange={(event) => {
          drafts.setCaret(draftKey, event.target.selectionEnd);
          setValue(event.target.value);
        }}
        onSelect={(event) => drafts.setCaret(draftKey, event.currentTarget.selectionEnd)}
        onKeyDown={onKeyDown}
        onFocus={() => drafts.setActive(draftKey)}
      />
      <div className="row">
        <button
          type="button"
          className={quiet ? 'button' : 'button button--primary'}
          aria-busy={busy}
          disabled={!canSend}
          onClick={() => onSubmit(text)}
        >
          {submitLabel}
        </button>
        {secondary && (
          <button type="button" className="button" disabled={!canSend} onClick={() => secondary.onSubmit(text)}>
            {secondary.label}
          </button>
        )}
        <span className="composer__keys">{held ? 'stop dictating to send' : '↵ send · ⇧↵ new line'}</span>
        {mic && (
          <span className="composer__mic" onClickCapture={() => drafts.setActive(draftKey)}>
            {mic}
          </span>
        )}
      </div>
    </div>
  );
}
