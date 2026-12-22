import type { DocUpdate, InboxMessage, Question, Snapshot } from '../../../shared/types';

/** The longest text the server takes: MAX_TEXT in channel.mjs. */
export const MAX_TEXT = 4000;

/** The item or the ticket a panel is about. */
export type Subject = { itemId: string; ticketKey?: undefined } | { ticketKey: string; itemId?: undefined };

/** A question about a text to publish. */
export type DocQuestion = Question & { doc: DocUpdate };
export const isDoc = (q: Question): q is DocQuestion => Boolean(q.doc);

export const isAbout = (message: InboxMessage, subject: Subject): boolean =>
  message.itemId === subject.itemId && message.ticketKey === subject.ticketKey;

/** The answer already sent to a question: the server's, or else the newest one this page can see. */
export function decisionOn({ sent }: Snapshot, subject: Subject, { id, answer }: Question): Question['answer'] {
  if (answer) return answer;
  if (!id) return undefined;
  const last = sent.findLast((m) => m.type === 'decision' && m.questionId === id && isAbout(m, subject));
  return last?.maybe ? undefined : last; // "not sure" answers nothing
}

export function answerText(
  { optionId, optionIds, maybe, text }: Pick<InboxMessage, 'optionId' | 'optionIds' | 'maybe' | 'text'>,
  question?: Question,
): string {
  const label = (id: string) => question?.options?.find((o) => o.id === id)?.label ?? id;
  const ids = optionIds ?? (optionId ? [optionId] : []);
  const chosen = maybe ? 'Not sure yet, tell me more.' : ids.map(label).join(', ');
  return [chosen, text].filter(Boolean).join(' ');
}

export function time(at: string): string {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** One line saying what a message was, in the words of the map. */
export function describe(message: InboxMessage, { nodes, prepared, closing }: Snapshot): string {
  const { type, text, itemId, questionId, action, target, place, agentId, ticketKey, sessionId, anyway } = message;
  const id = itemId ?? ticketKey;
  const about = nodes.find((n) => id && (n.itemId === id || n.ticketKey === id))?.label ?? id;
  if (type === 'review' || type === 'close') {
    const session = closing?.find((s) => s.id === sessionId)?.title ?? `session ${sessionId}`;
    if (type === 'review') return `Check for unfinished work: ${session}`;
    return `Close session: ${session}${anyway ? ' (although the check found something)' : ''}`;
  }
  if (type === 'start') return `Start work: ${about ?? 'unnamed'}`;
  if (type === 'move') return `Move to a ticket or the Action board: ${about ?? id}`;
  if (type === 'drop') return `Drop: ${about ?? id}`;
  if (type === 'done') return `Mark as done: ${about ?? 'unnamed'}`;
  if (type === 'approve')
    return [`Approved for ${about}: ${action}`, target, place && `Where: ${place}`, text].filter(Boolean).join('\n');
  if (type === 'decision') {
    const question = prepared.find((p) => p.itemId === id)?.questions?.find((q) => q.id === questionId);
    return [`${about}:`, questionId && question?.question, answerText(message, question)].filter(Boolean).join(' ');
  }
  if (agentId) return `To ${nodes.find((n) => n.agentId === agentId)?.label ?? agentId}: ${text ?? ''}`;
  return about ? `${about}: ${text ?? ''}` : (text ?? '');
}

/** Several ticks kept in one draft string. */
export function ticks(draft: string): string[] {
  try {
    const list: unknown = JSON.parse(draft || '[]');
    return Array.isArray(list) ? list.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export const toggled = (picked: readonly string[], id: string): string =>
  JSON.stringify(picked.includes(id) ? picked.filter((p) => p !== id) : [...picked, id]);
