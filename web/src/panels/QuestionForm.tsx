import { useState, type ReactNode } from 'react';
import type { Question, Snapshot } from '../../../shared/types';
import { buildAnswer } from '../deck';
import { Composer } from './Composer';
import { SendNote } from './SendNote';
import { dispatch, useDraft, useLatest } from './store';
import { answerText, decisionOn, time, type Subject } from './text';
import type { Send } from './types';

interface Props {
  subject: Subject;
  question: Question;
  snapshot: Snapshot;
  send: Send;
  mic?: ReactNode;
}

function ticks(draft: string): string[] {
  try {
    const list: unknown = JSON.parse(draft || '[]');
    return Array.isArray(list) ? list.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/** One question with its options and text box; once answered, the answer with a way to change it. */
export function QuestionForm({ subject, question: q, snapshot, send, mic }: Props) {
  const id = subject.itemId ?? subject.ticketKey;
  const slot = q.id ? `${id}/${q.id}` : id;
  const draftKey = `item:${slot}`;
  const optionKey = `option:${slot}`;
  const answerKey = `answer:${slot}`;
  const [option, setOption] = useDraft(optionKey);
  const entry = useLatest(answerKey);
  const [changing, setChanging] = useState(false);
  const multi = q.kind === 'multi';
  // A draft is one string, so several ticks are kept as a list in it.
  const picked = multi ? ticks(option) : (q.options?.filter((o) => o.id === option).map((o) => o.id) ?? []);
  const tick = (tid: string) =>
    setOption(JSON.stringify(picked.includes(tid) ? picked.filter((p) => p !== tid) : [...picked, tid]));
  const known = decisionOn(snapshot, subject, q);
  // A send that worked counts at once, before the next update carries it.
  const stored = entry?.status === 'sent' ? { ...entry.message, at: entry.at } : undefined;
  const mine = stored?.maybe ? undefined : stored;
  const answer = mine && (!known || mine.at > known.at) ? mine : known;
  const more = q.maybe ?? (stored?.maybe && stored.rev === q.rev ? stored : undefined);

  if (answer && !changing)
    return (
      <div className="section">
        <p className="text dim">{q.question}</p>
        <p className="text" role="status">
          Answer sent: {answerText(answer, q)}
        </p>
        <div className="row">
          <span className="dim small">{time(answer.at)} · Jarvis is on it</span>
          <button type="button" className="button" onClick={() => setChanging(true)}>
            Change answer
          </button>
        </div>
      </div>
    );

  function sendAnswer(text: string) {
    setChanging(false);
    void dispatch({
      key: answerKey,
      message: {
        type: 'decision',
        ...subject,
        ...(q.id && { questionId: q.id }),
        ...(q.rev && { rev: q.rev }),
        // Words with nothing ticked are still a note.
        ...(buildAnswer({ kind: q.kind ?? 'choice', options: q.options }, picked, text) ?? { text }),
      },
      send,
      draftKeys: [draftKey, optionKey],
    });
  }

  return (
    <div className="section">
      {q.context && <p className="text dim">{q.context}</p>}
      {more && (
        <p className="note note--sent" role="status">
          You asked for more. It stays open until Jarvis rewrites it.
        </p>
      )}
      <fieldset className="options">
        <legend className="text">{q.question}</legend>
        {q.options?.map((o) => (
          <label className="option" key={o.id}>
            <input
              type={multi ? 'checkbox' : 'radio'}
              name={optionKey}
              checked={picked.includes(o.id)}
              onChange={() => (multi ? tick(o.id) : setOption(o.id))}
            />
            <span className="option__body">
              <span>
                {o.label}
                {o.recommended && <span className="badge">Recommended</span>}
              </span>
              {o.detail && <span className="dim small text">{o.detail}</span>}
            </span>
          </label>
        ))}
      </fieldset>
      <Composer
        draftKey={draftKey}
        label="Your answer or note"
        submitLabel="Send answer"
        onSubmit={sendAnswer}
        allowEmpty={picked.length > 0}
        busy={entry?.status === 'sending'}
        mic={mic}
      />
      <SendNote entry={entry} />
    </div>
  );
}
