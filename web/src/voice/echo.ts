// Did Jarvis hear itself? The browser takes its voice out of the microphone, but not always well enough.
/** From this share on, what was heard is taken for Jarvis's own voice. */
export const ECHO = 0.6;
/** Below this it is taken for someone else. In between it may be a badly heard echo. */
export const UNSURE = 0.5;
const SLACK = 2; // words that may be missing from what was heard, within one stretch

/** Lower case words without punctuation. */
export const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** How many words of `a` are in `b` in the same order. */
function inOrder(a: readonly string[], b: readonly string[]): number {
  let row = new Array<number>(b.length + 1).fill(0);
  for (const word of a) {
    const next = [0];
    b.forEach((other, i) => next.push(word === other ? (row[i] ?? 0) + 1 : Math.max(row[i + 1] ?? 0, next[i] ?? 0)));
    row = next;
  }
  return row.at(-1) ?? 0;
}

/**
 * The share, 0 to 1, of the words heard that Jarvis said in the same order within one stretch about as long.
 * Without the stretch, a few common words would match any long reply.
 */
export function overlap(heard: string, spoken: string): number {
  const words = wordsOf(heard);
  const said = wordsOf(spoken);
  if (!words.length) return 0;
  const size = words.length + SLACK;
  let most = 0;
  for (let at = 0; at < Math.max(1, said.length - size + 1); at++)
    most = Math.max(most, inOrder(words, said.slice(at, at + size)));
  return most / words.length;
}
