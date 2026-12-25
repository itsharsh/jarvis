import { describe, expect, it } from 'vitest';
import {
  buildAnswer,
  buildOther,
  cardKey,
  deckState,
  MAX_OTHER,
  optionForKey,
  orderCards,
  otherForKey,
  progress,
  type Card,
} from './logic';

const card = (id: string, patch: Partial<Card> = {}): Card => ({ id, kind: 'choice', question: `${id}?`, ...patch });
const options = [
  { id: 'yes', label: 'Yes' },
  { id: 'no', label: 'No' },
  { id: 'maybe', label: 'Maybe' },
];

describe('order', () => {
  it('puts unblocking cards first, then the smaller rank, else as given', () => {
    const cards = [card('a'), card('b', { rank: 2 }), card('c', { unblocks: true }), card('d', { rank: 1 }), card('e')];
    expect(orderCards(cards).map((c) => c.id)).toEqual(['c', 'd', 'b', 'a', 'e']);
  });

  it('deals skipped cards to the back', () => {
    const cards = [card('a'), card('b')];
    expect(deckState(cards, new Set())).toEqual({ current: cards[0], skipped: 0 });
    expect(deckState(cards, new Set(['a']))).toEqual({ current: cards[1], skipped: 1 });
    expect(deckState(cards, new Set(['a', 'b', 'gone']))).toEqual({ current: undefined, skipped: 2 });
  });

  it('counts where the user is', () => {
    expect(progress(9, 9, 0)).toEqual({ at: 1, of: 9 });
    expect(progress(9, 7, 1)).toEqual({ at: 4, of: 9 });
    expect(progress(2, 2, 2)).toEqual({ at: 2, of: 2 });
  });
});

describe('answers', () => {
  it('maps number keys to options', () => {
    expect(optionForKey(card('a', { options }), '2')?.id).toBe('no');
    expect(optionForKey(card('a', { options }), '4')).toBeUndefined();
    expect(optionForKey(card('a', { options }), '0')).toBeUndefined();
    expect(optionForKey(card('a'), '1')).toBeUndefined();
  });

  it('keeps only ids the card offers', () => {
    expect(buildAnswer(card('a', { options }), ['approve'])).toBeNull();
    expect(buildAnswer(card('a', { options }), ['yes'], '  ok  ')).toEqual({ optionId: 'yes', text: 'ok' });
    expect(buildAnswer(card('a'), [], 'words')).toEqual({ text: 'words' });
    expect(buildAnswer(card('a'), [], ' ')).toBeNull();
  });

  it('sends several ticks together, in the order offered, and nothing without one', () => {
    const multi = card('a', { kind: 'multi', options });
    expect(buildAnswer(multi, ['no', 'yes'])).toEqual({ optionIds: ['yes', 'no'] });
    expect(buildAnswer(multi, ['no'], 'x')).toEqual({ optionIds: ['no'], text: 'x' });
    expect(buildAnswer(multi, [], 'x')).toBeNull();
  });

  it('never sends maybe as a choice', () => {
    const three = card('a', { kind: 'yesnomaybe', options });
    expect(buildAnswer(three, ['maybe'], 'why?')).toEqual({ maybe: true, text: 'why?' });
    expect(buildAnswer(three, ['maybe'])).toEqual({ maybe: true });
    expect(buildAnswer(three, ['yes'])).toEqual({ optionId: 'yes' });
  });

  it('sends own words alone, or with the ticks of a multi card, and never empty or too long', () => {
    expect(buildOther(card('a', { options }), ['yes'], ' Green ')).toEqual({ other: true, text: 'Green' });
    const multi = card('a', { kind: 'multi', options });
    expect(buildOther(multi, ['no', 'yes', 'forged'], 'Green')).toEqual({
      other: true,
      optionIds: ['yes', 'no'],
      text: 'Green',
    });
    expect(buildOther(multi, [], 'Green')).toEqual({ other: true, text: 'Green' });
    expect(buildOther(multi, ['yes'], '  ')).toBeNull();
    expect(buildOther(card('a'), [], 'x'.repeat(MAX_OTHER))).toBeTruthy();
    expect(buildOther(card('a'), [], 'x'.repeat(MAX_OTHER + 1))).toBeNull();
  });

  it('gives Other the number after the last option', () => {
    expect(['3', '4', '5', 'x'].map((k) => otherForKey(card('a', { options }), k))).toEqual([
      false,
      true,
      false,
      false,
    ]);
    expect(otherForKey(card('a'), '1')).toBe(false);
  });

  it('tells wordings apart', () => {
    expect(cardKey(card('a', { version: '1' }))).not.toBe(cardKey(card('a', { version: '2' })));
  });
});
