// Writes dictated text into a text box at the cursor without ever touching what the person typed.
export interface Span {
  start: number;
  end: number;
}

/** Puts `text` where the span is, spaced from its neighbours. The new span is what dictation owns. */
export function place(value: string, span: Span, text: string): { value: string; span: Span } {
  const before = value.slice(0, span.start);
  const after = value.slice(span.end);
  const lead = text && before && !/\s$/.test(before) ? ' ' : '';
  const trail = text && after && !/^[\s.,;:!?)]/.test(after) ? ' ' : '';
  const own = lead + text + trail;
  return { value: before + own + after, span: { start: span.start, end: span.start + own.length } };
}

/** Where the span is after an edit, or null when the edit reached into it. */
export function follow(before: string, after: string, span: Span): Span | null {
  const short = Math.min(before.length, after.length);
  let head = 0;
  while (head < short && before[head] === after[head]) head++;
  let tail = 0;
  while (tail < short && before.at(-1 - tail) === after.at(-1 - tail)) tail++;
  const delta = after.length - before.length;
  // Repeated characters make the edit's place ambiguous, so try it as far left and as far right as it fits.
  for (const [from, kept] of [
    [Math.min(head, short - tail), tail],
    [head, Math.min(tail, short - head)],
  ] as const) {
    if (before.length - kept <= span.start) return { start: span.start + delta, end: span.end + delta };
    if (from >= span.end) return span;
  }
  return null;
}

/** Keeps the person's cursor on the same spot of their own text; one at the end of the dictation moves with it. */
export function moveCaret(caret: number, from: Span, to: Span): number {
  if (caret >= from.end) return caret + to.end - from.end;
  return caret > from.start ? Math.min(caret, to.end) : caret;
}

export interface Box {
  get(): string;
  caret(): number;
  /** Stores the text and where the cursor belongs in it. */
  set(value: string, caret: number): void;
}

/** One dictation into one box. */
export function createInsert(box: Box, commit: (heard: number) => void) {
  const at = Math.min(box.caret(), box.get().length);
  let span: Span = { start: at, end: at };
  let value = box.get();
  let heard = 0; // how far into the recording the text shown now reaches
  let writing = false;

  const put = (text: string) => {
    const next = place(box.get(), span, text);
    const caret = moveCaret(box.caret(), span, next.span);
    span = next.span;
    value = next.value;
    writing = true;
    box.set(next.value, caret);
    writing = false;
  };

  return {
    write(text: string, reaches = heard) {
      heard = reaches;
      put(text);
    },
    /** Takes out only what dictation wrote and the person has not touched. */
    discard() {
      put('');
    },
    /** Call on every change to the box. */
    edited() {
      const now = box.get();
      if (writing || now === value) return;
      const moved = follow(value, now, span);
      value = now;
      if (moved) span = moved;
      else {
        // They changed the dictated words: those are theirs now, and dictation goes on after them.
        const end = Math.min(now.length, box.caret());
        span = { start: end, end };
        commit(heard);
      }
    },
  };
}
