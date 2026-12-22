import type { ReactNode } from 'react';
import type { InboxMessage, Snapshot } from '../../../shared/types';
import { Approval } from './Approval';
import { Composer } from './Composer';
import { DocUpdate } from './DocUpdate';
import { QuestionForm } from './QuestionForm';
import { SendNote } from './SendNote';
import { dispatch, useLatest } from './store';
import { decisionOn, isDoc, type Subject } from './text';
import type { Send } from './types';

interface Props {
  subject: Subject;
  snapshot: Snapshot;
  send: Send;
  mic?: ReactNode;
  /** Shown when Jarvis has prepared nothing. */
  empty: string;
}

/** What Jarvis needs from the user about an item or a ticket: answers, an approval, or just a note. */
export function Prepared({ subject, snapshot, send, mic, empty }: Props) {
  const id = subject.itemId ?? subject.ticketKey;
  const prepared = snapshot.prepared.find((p) => p.itemId === id);
  const questions = prepared?.questions ?? [];
  const waiting = questions.some((q) => !decisionOn(snapshot, subject, q));
  const asks = Boolean(prepared?.action ?? prepared?.draft);
  const draftKey = `item:${id}`;
  const noteKey = `answer:${id}`;
  const note = useLatest(noteKey);

  function tell(text: string) {
    const message: InboxMessage = { type: 'message', ...subject, text };
    void dispatch({ key: noteKey, message, send, draftKeys: [draftKey] });
  }

  return (
    <>
      {questions.map((q) =>
        isDoc(q) ? (
          <DocUpdate key={`${id}/${q.id}`} subject={subject} question={q} snapshot={snapshot} send={send} />
        ) : (
          <QuestionForm key={q.id ?? ''} subject={subject} question={q} snapshot={snapshot} send={send} mic={mic} />
        ),
      )}
      {prepared && asks && <Approval subject={subject} prepared={prepared} send={send} quiet={waiting} />}
      {!questions.length && !asks && <p className="empty">{empty}</p>}
      {/* An open question has its own box, which takes notes too. */}
      {!waiting && (
        <>
          <Composer
            draftKey={draftKey}
            label="Note to Jarvis"
            submitLabel="Tell Jarvis"
            onSubmit={tell}
            busy={note?.status === 'sending'}
            quiet
            mic={mic}
          />
          <SendNote entry={note} />
        </>
      )}
    </>
  );
}
