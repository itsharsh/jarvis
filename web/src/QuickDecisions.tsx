import type { Snapshot } from '../../shared/types';
import { Deck } from './deck';
import { answerCard, type JarvisCard } from './deckCards';
import { Approval } from './panels/Approval';
import { MAX_TEXT } from './panels/text';
import type { Send } from './panels/types';

interface Props {
  cards: JarvisCard[];
  snapshot: Snapshot;
  send: Send;
  onClose(): void;
}

/** The deck, wired to Jarvis. An action keeps its own approval, apart from the answer. */
export function QuickDecisions({ cards, snapshot, send, onClose }: Props) {
  return (
    <Deck
      cards={cards}
      maxNote={MAX_TEXT}
      onClose={onClose}
      onAnswer={(card, answer) => answerCard(card as JarvisCard, answer, send)}
      renderExtra={(card) => {
        const { itemId, subject } = card as JarvisCard;
        const prepared = snapshot.prepared.find((p) => p.itemId === itemId);
        if (!prepared?.action && !prepared?.draft) return null;
        return (
          <>
            <p className="note">Answering the question does not approve this. Only the button below does.</p>
            <Approval key={card.id} subject={subject} prepared={prepared} send={send} quiet />
          </>
        );
      }}
    />
  );
}
