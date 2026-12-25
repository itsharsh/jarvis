import type { NaturalVoice } from './hooks/useNaturalVoice';
import type { TalkState, TalkUpdate } from './voice/talk';

const STATES: Record<TalkState, string> = {
  off: '',
  listening: 'Listening',
  hearing: 'Hearing you',
  thinking: 'Jarvis is working on it',
  speaking: 'Jarvis is speaking',
};

/** What speaking to Jarvis does while it speaks. */
export const TO_STOP = 'Speak to stop it. It does not hear what you say over it: say that once it is quiet.';

/** The conversation as text, under the map: what state it is in, what you said, what came back. */
export function TalkBar({
  state,
  words,
  reply,
  other,
  notice,
  stoppable,
  natural,
}: TalkUpdate & { natural?: NaturalVoice }) {
  if (state === 'off' && !notice) return null;
  return (
    <div className="talk" data-state={state}>
      <p role="status" className="talk__state">
        {STATES[state]}
        {stoppable && '. ' + TO_STOP}
      </p>
      {natural && state !== 'off' && (
        <label className="talk__voice">
          <input type="checkbox" checked={natural.on} onChange={(event) => natural.set(event.target.checked)} />
          Natural voice
        </label>
      )}
      <p role="status" className="talk__notice">
        {notice}
      </p>
      <div className="talk__text">
        {words && <p className="talk__words">You: {words}</p>}
        {reply && <p className="talk__reply">Jarvis: {reply}</p>}
        {other && <p className="talk__reply">New from Jarvis: {other}</p>}
      </div>
    </div>
  );
}
