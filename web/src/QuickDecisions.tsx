import type { Snapshot } from '../../shared/types';
import { Deck } from './deck';
import { answerCard, type JarvisCard } from './deckCards';
import { Approval } from './panels/Approval';
import { DocUpdate } from './panels/DocUpdate';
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
      onClose={() => {
        onClose();
        // With nothing left the bar button is gone, and focus would be left nowhere.
        if (!cards.length) document.querySelector<HTMLElement>('.top__needs')?.focus();
      }}
      onAnswer={(card, answer) => answerCard(card as JarvisCard, answer, send)}
      renderExtra={(card, turn) => {
        const { itemId, subject, questionId, doc } = card as JarvisCard;
        // An action of the item itself waits in its panel: one approval on a card.
        if (doc) return <DocUpdate subject={subject} question={doc} snapshot={snapshot} send={send} turn={turn} />;
        const prepared = snapshot.prepared.find((p) => p.itemId === itemId);
        if (!prepared?.action && !prepared?.draft) return null;
        return (
          <>
            <p className="note">Answering the question does not approve this. Only the button below does.</p>
            <Approval
              key={card.id}
              subject={subject}
              prepared={prepared}
              send={send}
              asked={{ questionId, rev: card.version }}
              quiet
              whole
            />
          </>
        );
      }}
    />
  );
}
