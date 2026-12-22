import { useState, type ReactNode } from 'react';
import type { Question, Snapshot } from '../../../shared/types';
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
  const picked = q.options?.find((o) => o.id === option);
  const known = decisionOn(snapshot, subject, q);
  // A send that worked counts at once, before the next update carries it.
  const mine = entry?.status === 'sent' ? { ...entry.message, at: entry.at } : undefined;
  const answer = mine && (!known || mine.at > known.at) ? mine : known;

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
        ...(picked && { optionId: picked.id }),
        ...(text && { text }),
      },
      send,
      draftKeys: [draftKey, optionKey],
    });
  }

  return (
    <div className="section">
      {q.context && <p className="text dim">{q.context}</p>}
      <fieldset className="options">
        <legend className="text">{q.question}</legend>
        {q.options?.map((o) => (
          <label className="option" key={o.id}>
            <input type="radio" name={optionKey} checked={option === o.id} onChange={() => setOption(o.id)} />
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
        allowEmpty={Boolean(picked)}
        busy={entry?.status === 'sending'}
        mic={mic}
      />
      <SendNote entry={entry} />
    </div>
  );
}
