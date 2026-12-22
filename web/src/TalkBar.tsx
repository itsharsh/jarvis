import type { TalkState, TalkUpdate } from './voice/talk';

const STATES: Record<TalkState, string> = {
  off: '',
  listening: 'Listening',
  hearing: 'Hearing you',
  thinking: 'Jarvis is working on it',
  speaking: 'Jarvis is speaking',
};

/** The conversation as text, under the map: what state it is in, what you said, what came back. */
export function TalkBar({ state, words, reply, other, notice }: TalkUpdate) {
  if (state === 'off' && !notice) return null;
  return (
    <div className="talk" data-state={state}>
      <p role="status" className="talk__state">
        {STATES[state]}
      </p>
      {words && <p className="talk__words">You: {words}</p>}
      {reply && <p className="talk__reply">Jarvis: {reply}</p>}
      {other && <p className="talk__reply">New from Jarvis: {other}</p>}
      <p role="status" className="talk__notice">
        {notice}
      </p>
    </div>
  );
}
