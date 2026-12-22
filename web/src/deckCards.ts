// What Jarvis puts in the deck, and how an answer goes back. The deck itself knows none of this.
import type { Question, Snapshot } from '../../shared/types';
import type { Card, DeckAnswer } from './deck';
import { marks, today } from './graph/importance';
import { dispatch, type Entry } from './panels/store';
import { decisionOn, type Subject } from './panels/text';
import type { Send } from './panels/types';

export interface JarvisCard extends Card {
  subject: Subject;
  slot: string;
  questionId?: string;
  itemId: string;
}

/** An answer this page sent counts at once, unless the question has been reworded since. */
const sentFrom = (entries: readonly Entry[], slot: string, q: Question) =>
  entries.some((e) => e.key === `answer:${slot}` && e.status === 'sent' && e.message.rev === q.rev);

/** Open, unanswered questions on things that are still on the map. Sessions being closed have their own flow. */
export function deckCards(snapshot: Snapshot, entries: readonly Entry[], now = today()): JarvisCard[] {
  const { nodes, prepared, closing = [] } = snapshot;
  const order = marks(nodes, now);
  const settling = new Set(closing.filter((s) => !s.closed).flatMap((s) => s.items.map((i) => i.itemId)));
  return prepared.flatMap(({ itemId, questions = [] }) => {
    const ticket = nodes.find((n) => n.ticketKey === itemId);
    const node = ticket ?? nodes.find((n) => n.itemId === itemId);
    if (!node || node.status === 'finished' || node.status === 'closing' || settling.has(itemId)) return [];
    const subject: Subject = ticket ? { ticketKey: itemId } : { itemId };
    return questions.flatMap((q) => {
      const slot = q.id ? `${itemId}/${q.id}` : itemId;
      if (decisionOn(snapshot, subject, q) || q.maybe || sentFrom(entries, slot, q)) return [];
      return {
        id: slot,
        version: q.rev,
        kind: q.kind ?? 'choice',
        question: q.question,
        about: node.label,
        context: q.context,
        options: q.options,
        unblocks: q.unblocks,
        rank: order.get(node.id)?.order,
        subject,
        slot,
        questionId: q.id,
        itemId,
      };
    });
  });
}

/** Sends a card's answer the way the panels do. It is only ever a `decision`, never an approval. */
export async function answerCard(card: JarvisCard, answer: DeckAnswer, send: Send): Promise<void> {
  const { optionId, optionIds, maybe, text } = answer;
  let failure: unknown;
  await dispatch({
    key: `answer:${card.slot}`,
    message: {
      type: 'decision',
      ...card.subject,
      ...(card.questionId && { questionId: card.questionId }),
      ...(card.version && { rev: card.version }),
      ...(optionId !== undefined && { optionId }),
      ...(optionIds && { optionIds }),
      ...(maybe && { maybe }),
      ...(text && { text }),
    },
    send: (message) =>
      send(message).catch((error: unknown) => {
        failure = error;
        throw error;
      }),
  });
  if (failure !== undefined) throw failure;
}
