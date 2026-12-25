/** Pure rules of the card deck: order, skipping, and what an answer says. No React, no host. */

/** A `custom` card is answered through what the host shows on it. */
export type CardKind = 'choice' | 'yesno' | 'yesnomaybe' | 'multi' | 'custom';

export interface DeckOption {
  id: string;
  label: string;
  detail?: string;
  recommended?: boolean;
}

export interface Card {
  /** Stable while the question is the same question. */
  id: string;
  /** Changes whenever its wording does, so picks made for the old words are dropped. */
  version?: string;
  kind: CardKind;
  question: string;
  /** What it is about, in the host's words. */
  about?: string;
  context?: string;
  /** For `yesnomaybe`, the option with the id `maybe` sends "tell me more". */
  options?: DeckOption[];
  /** Work waits for this answer: these come first. */
  unblocks?: boolean;
  /** The host's priority. Smaller comes first. */
  rank?: number;
}

/** What one card was answered with. `maybe` is not a choice and must never be read as a yes. */
export interface DeckAnswer {
  optionId?: string;
  optionIds?: string[];
  maybe?: true;
  /** `text` is the answer itself, in place of the options or, on a `multi` card, next to those picked. */
  other?: true;
  text?: string;
}

export const MAYBE = 'maybe';
/** The longest answer in own words: MAX_OTHER in entry.mjs. */
export const MAX_OTHER = 500;

export const cardKey = ({ id, version }: Card): string => JSON.stringify([id, version]);

const rankOf = ({ rank }: Card) => rank ?? Number.MAX_SAFE_INTEGER;

/** Unblocking cards first, then by rank; otherwise as given. */
export const orderCards = (cards: readonly Card[]): Card[] =>
  [...cards].sort((a, b) => Number(Boolean(b.unblocks)) - Number(Boolean(a.unblocks)) || rankOf(a) - rankOf(b));

export interface DeckState {
  /** The card on top, or none when every card left was skipped. */
  current?: Card;
  /** How many of the cards left were skipped. */
  skipped: number;
}

/** Skipped cards go to the back: they are not dealt again until the deck is gone through again. */
export function deckState(cards: readonly Card[], skipped: ReadonlySet<string>): DeckState {
  const ordered = orderCards(cards);
  return {
    current: ordered.find((c) => !skipped.has(c.id)),
    skipped: ordered.filter((c) => skipped.has(c.id)).length,
  };
}

/** "3 of 9": `seen` is every card dealt since the deck opened, including those answered since. */
export function progress(seen: number, left: number, skipped: number): { at: number; of: number } {
  return { at: Math.min(seen, seen - left + skipped + 1), of: seen };
}

/** The option a number key stands for: 1 is the first. */
export function optionForKey({ options }: Card, key: string): DeckOption | undefined {
  return /^[1-9]$/.test(key) ? options?.[Number(key) - 1] : undefined;
}

/** Whether a number key stands for "Other", which comes after the last option. */
export const otherForKey = ({ options }: Card, key: string): boolean =>
  /^[1-9]$/.test(key) && Number(key) === (options?.length ?? NaN) + 1;

/** The answer in own words, with what is picked on a `multi` card; null while it is empty or too long. */
export function buildOther(
  { kind, options = [] }: Pick<Card, 'kind' | 'options'>,
  picked: readonly string[],
  words: string,
): DeckAnswer | null {
  const text = words.trim();
  if (!text || text.length > MAX_OTHER) return null;
  const ids = kind === 'multi' ? options.map((o) => o.id).filter((id) => picked.includes(id)) : [];
  return { other: true, ...(ids.length && { optionIds: ids }), text };
}

/**
 * The answer made of what is picked and typed; null while there is nothing to send.
 * Only ids the card offers get through, and `maybe` on a yes/no/maybe card is never sent as a choice.
 */
export function buildAnswer(
  { kind, options = [] }: Pick<Card, 'kind' | 'options'>,
  picked: readonly string[],
  note = '',
): DeckAnswer | null {
  const text = note.trim();
  const said = text ? { text } : {};
  const ids = options.map((o) => o.id).filter((id) => picked.includes(id));
  if (kind === 'multi') return ids.length ? { optionIds: ids, ...said } : null;
  const [id] = ids;
  if (id === undefined) return text ? { text } : null;
  if (kind === 'yesnomaybe' && id === MAYBE) return { maybe: true, ...said };
  return { optionId: id, ...said };
}
