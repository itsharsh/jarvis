import type { MicState } from './voice/mic';

const labels: Record<MicState, string> = {
  idle: 'Dictate',
  starting: 'Starting…',
  recording: 'Stop dictating',
  transcribing: 'Writing it down…',
  error: 'Dictate again',
};

export interface MicButtonProps {
  state: MicState;
  level?: number;
  reason?: string;
  notice?: string;
  toggle(): void;
  /** "Write as I speak". */
  live: boolean;
  setLive(on: boolean): void;
}

export function MicButton({ state, level = 0, reason, notice, toggle, live, setLive }: MicButtonProps) {
  const busy = state === 'starting' || state === 'recording' || state === 'transcribing';
  const recording = state === 'recording';
  return (
    <>
      <button
        type="button"
        className="button mic"
        data-state={state}
        disabled={state === 'transcribing'}
        onClick={toggle}
      >
        {recording && <meter className="mic__level" aria-label="Microphone level" min={0} max={1} value={level} />}
        {labels[state]}
      </button>
      <label className="mic__live">
        <input type="checkbox" checked={live} disabled={busy} onChange={(event) => setLive(event.target.checked)} />
        Write as I speak
      </label>
      <span role="status" className="mic__reason">
        {state === 'error' ? reason : busy ? notice : ''}
      </span>
    </>
  );
}
