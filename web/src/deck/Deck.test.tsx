import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Deck, SETTLE_MS, type DeckProps } from './Deck';
import type { Card } from './logic';

const yesNo = [
  { id: 'yes', label: 'Yes', detail: 'Starts today', recommended: true },
  { id: 'no', label: 'No' },
];
const gate: Card = { id: 'gate', kind: 'yesno', question: 'Paint the gate?', about: 'Garden', options: yesNo };
const shed: Card = {
  id: 'shed',
  kind: 'yesnomaybe',
  question: 'Move the shed?',
  context: 'It blocks the path.',
  options: [...yesNo, { id: 'maybe', label: 'Maybe, tell me more' }],
};
const tools: Card = {
  id: 'tools',
  kind: 'multi',
  question: 'Which tools?',
  options: [
    { id: 'saw', label: 'Saw' },
    { id: 'rake', label: 'Rake' },
  ],
};
const name: Card = { id: 'name', kind: 'choice', question: 'Name the boat?' };

// jsdom has no modal dialogs. Trapping and returning focus is the browser's, and is checked in a real one.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
});
// A person who reads each card before answering: the helpers wait, `fireEvent` alone does not.
// The clock stands still otherwise, so a slow run cannot outlast the guard.
const wait = () => vi.advanceTimersByTime(SETTLE_MS);
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function deal(cards: Card[], patch: Partial<DeckProps> = {}) {
  const onAnswer = vi.fn<DeckProps['onAnswer']>(() => Promise.resolve());
  const onClose = vi.fn();
  const props = { cards, onAnswer, onClose, ...patch };
  const view = render(<Deck {...props} />);
  return { onAnswer, onClose, deal: (next: Card[]) => view.rerender(<Deck {...props} cards={next} />) };
}

const heading = () => screen.getByRole('heading', { level: 3 });
const button = (words: RegExp) => screen.getByRole('button', { name: words });
const press = (key: string, more: object = {}) =>
  act(async () => {
    wait();
    fireEvent.keyDown(document.activeElement ?? heading(), { key, ...more });
  });
const click = (element: Element, detail = 1) =>
  act(async () => {
    wait();
    fireEvent.click(element, { detail });
  });
/** Input that arrives before anyone could have read the card. */
const rush = (element: Element, detail = 1) => act(async () => void fireEvent.click(element, { detail }));

describe('the deck', () => {
  it('shows one question with its place, context and recommended answer, and moves on once answered', async () => {
    const { onAnswer } = deal([gate, shed]);
    expect(heading().textContent).toBe('Paint the gate?');
    expect(document.activeElement).toBe(heading());
    expect(screen.getByRole('status').textContent).toBe('1 of 2');
    expect(screen.getByText('Recommended')).toBeTruthy();
    expect(screen.getByText('Starts today')).toBeTruthy();
    await click(button(/^Yes/));
    expect(onAnswer).toHaveBeenCalledWith(gate, { optionId: 'yes' });
    expect(heading().textContent).toBe('Move the shed?');
    expect(document.activeElement).toBe(heading());
    expect(screen.getByRole('status').textContent).toBe('2 of 2');
    expect(screen.getByText('It blocks the path.')).toBeTruthy();
    await click(button(/^No/));
    expect(heading().textContent).toBe('Nothing left to decide');
    await click(button(/Done for now/));
  });

  it('sends maybe with a note, never as a yes', async () => {
    const { onAnswer } = deal([shed]);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'How far?' } });
    await click(button(/^Maybe/));
    expect(onAnswer).toHaveBeenCalledWith(shed, { maybe: true, text: 'How far?' });
  });

  it('keeps Send off until something is ticked, then sends every tick at once', async () => {
    const { onAnswer } = deal([tools]);
    const sendIt = button(/Send answer/) as HTMLButtonElement;
    expect(sendIt.disabled).toBe(true);
    await press('2');
    await press('1');
    await press('1');
    await click(screen.getByRole('checkbox', { name: /Saw/ }));
    expect(onAnswer).not.toHaveBeenCalled();
    await click(sendIt);
    expect(onAnswer).toHaveBeenCalledWith(tools, { optionIds: ['saw', 'rake'] });
  });

  it('takes words for a question without options', async () => {
    const { onAnswer } = deal([name]);
    fireEvent.change(screen.getByRole('textbox', { name: 'Your answer' }), { target: { value: 'Tug' } });
    await click(button(/Send answer/));
    expect(onAnswer).toHaveBeenCalledWith(name, { text: 'Tug' });
  });

  it('puts a skipped card at the back, sends nothing, and offers to go through them again', async () => {
    const { onAnswer } = deal([gate, shed]);
    await press('s');
    expect(heading().textContent).toBe('Move the shed?');
    await click(button(/Skip for now/));
    expect(heading().textContent).toBe('Only skipped cards are left (2)');
    await press('s');
    await click(button(/Go through them again/));
    expect(heading().textContent).toBe('Paint the gate?');
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it('answers by number key, but not from a box, a held key or a shortcut', async () => {
    const { onAnswer } = deal([gate]);
    fireEvent.keyDown(screen.getByRole('textbox'), { key: '1' });
    await press('1', { repeat: true });
    await press('1', { ctrlKey: true });
    await press('9');
    await press('Enter');
    expect(onAnswer).not.toHaveBeenCalled();
    await press('2');
    expect(onAnswer).toHaveBeenCalledWith(gate, { optionId: 'no' });
  });

  it('ignores the second click of a double click and anything while sending', async () => {
    let finish = () => {};
    const onAnswer = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    deal([gate, shed], { onAnswer });
    await click(button(/^Yes/), 2);
    expect(onAnswer).not.toHaveBeenCalled();
    await click(button(/^Yes/));
    await press('2');
    await press('s');
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(heading().textContent).toBe('Paint the gate?');
    await act(async () => finish());
    expect(heading().textContent).toBe('Move the shed?');
  });

  it('keeps a card that could not be sent and says why', async () => {
    deal([gate], { onAnswer: () => Promise.reject(new Error('this question has changed')) });
    await click(button(/^Yes/));
    expect(screen.getByRole('alert').textContent).toBe('Not sent: this question has changed');
    expect(heading().textContent).toBe('Paint the gate?');
    deal([shed], { onAnswer: () => Promise.reject('offline') });
  });

  it('keeps the card shown when something more urgent arrives', async () => {
    const view = deal([gate]);
    view.deal([{ ...shed, unblocks: true }, gate]);
    expect(heading().textContent).toBe('Paint the gate?');
    await click(button(/^Yes/));
    expect(heading().textContent).toBe('Move the shed?');
  });

  it('says so, and waits, when the card shown is reworded or taken away', async () => {
    const view = deal([tools, gate]);
    await click(screen.getByRole('checkbox', { name: /Saw/ }));
    view.deal([{ ...tools, version: '2' }, gate]);
    expect(heading().textContent).toBe('This question was reworded');
    expect(screen.getByText('Which tools?')).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
    await rush(button(/Move on/));
    expect(heading().textContent).toBe('This question was reworded');
    await click(button(/Move on/));
    expect((screen.getByRole('checkbox', { name: /Saw/ }) as HTMLInputElement).checked).toBe(false);
    view.deal([gate]);
    expect(heading().textContent).toBe('This question is no longer waiting');
    await click(button(/Move on/));
    expect(heading().textContent).toBe('Paint the gate?');
  });

  it('ignores clicks, keys and the host’s own buttons on a card that has just appeared', async () => {
    const extra = vi.fn();
    const renderExtra = () => (
      <button type="button" onClick={extra}>
        Extra
      </button>
    );
    const { onAnswer } = deal([gate], { renderExtra });
    await rush(button(/^Yes/));
    await rush(button(/Skip for now/));
    await rush(button(/Extra/));
    expect(fireEvent.keyDown(button(/Extra/), { key: 'Enter' })).toBe(false);
    fireEvent.keyDown(heading(), { key: '1' });
    wait();
    expect(fireEvent.keyDown(button(/Extra/), { key: 'Enter', repeat: true })).toBe(false);
    await rush(button(/Extra/), 2);
    expect([onAnswer.mock.calls.length, extra.mock.calls.length]).toEqual([0, 0]);
    expect(heading().textContent).toBe('Paint the gate?');
    expect(fireEvent.keyDown(button(/Extra/), { key: 'Enter' })).toBe(true);
    await rush(button(/Extra/));
    expect(extra).toHaveBeenCalledTimes(1);
  });

  it('does not tick the next card on the second click of a double click', async () => {
    deal([gate, tools]);
    await click(button(/^Yes/));
    const saw = screen.getByRole('checkbox', { name: /Saw/ }) as HTMLInputElement;
    await rush(saw, 2);
    await rush(saw);
    await click(saw, 2);
    expect(saw.checked).toBe(false);
    await click(saw);
    expect(saw.checked).toBe(true);
  });

  it('ignores a press that began before the card could be read', async () => {
    const view = deal([gate]);
    // Pressed too soon, let go later.
    fireEvent.pointerDown(button(/^Yes/));
    await click(button(/^Yes/));
    // Pressed on one card, let go on the next.
    wait();
    fireEvent.pointerDown(button(/^Yes/));
    view.deal([{ ...gate, version: '2' }]);
    await click(button(/Move on/));
    expect(heading().textContent).toBe('This question was reworded');
    expect(view.onAnswer).not.toHaveBeenCalled();
    fireEvent.pointerDown(button(/Move on/));
    await click(button(/Move on/));
    expect(heading().textContent).toBe('Paint the gate?');
  });

  it('closes on Escape, on the button and on a click outside', async () => {
    for (const shut of [
      () => press('Escape'),
      () => click(button(/^Close$/)),
      () => click(screen.getByRole('dialog')),
    ]) {
      const { onClose } = deal([gate]);
      await shut();
      expect(onClose).toHaveBeenCalledTimes(1);
      document.body.innerHTML = '';
    }
  });

  const field = () => screen.queryByRole<HTMLInputElement>('textbox', { name: 'Your own answer' });
  const write = (value: string) =>
    fireEvent.change(screen.getByRole('textbox', { name: 'Your own answer' }), { target: { value } });

  it.each([
    ['yes or no', gate],
    ['options', { ...shed, kind: 'choice' as const }],
    ['maybe', shed],
  ])('takes an answer in own words on a card with %s', async (_, card) => {
    const { onAnswer } = deal([card]);
    const choices = screen.getByRole('group', { name: 'Answers' }).querySelectorAll('button');
    expect([...choices].at(-1)?.textContent).toMatch(/^Other/);
    await click(button(/^Other/));
    expect(document.activeElement).toBe(field());
    expect(button(/^Other/).getAttribute('aria-expanded')).toBe('true');
    expect(heading().textContent).toBe(card.question);
    write('   ');
    expect((button(/^Send$/) as HTMLButtonElement).disabled).toBe(true);
    await press('Enter');
    expect(onAnswer).not.toHaveBeenCalled();
    write('1 coat, then see');
    await press('Enter', { isComposing: true });
    await press('Enter', { repeat: true });
    expect(onAnswer).not.toHaveBeenCalled();
    await press('Enter');
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith(card, { other: true, text: '1 coat, then see' });
  });

  it('sends own words together with the ticks of a multi card', async () => {
    const { onAnswer } = deal([tools]);
    await press('2');
    await click(screen.getByRole('checkbox', { name: /^Other/ }));
    expect(document.activeElement).toBe(field());
    expect(screen.queryByRole('button', { name: /Send answer/ })).toBeNull();
    write('A drill');
    await click(button(/^Send$/));
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith(tools, { other: true, optionIds: ['rake'], text: 'A drill' });
  });

  it('closes the field, not the deck, on Escape, wherever focus is on the card', async () => {
    const { onAnswer, onClose } = deal([gate]);
    await press('3');
    await press('Escape', { isComposing: true });
    expect(field()).toBeTruthy();
    await press('Escape');
    expect(field()).toBeNull();
    expect(document.activeElement).toBe(button(/^Other/));
    await press('3');
    button(/^Other/).focus();
    await press('Escape');
    expect(field()).toBeNull();
    await press('3');
    await click(button(/^Other/));
    expect(field()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    await press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it('keeps the same words in the note box and the field, and sends them with an option', async () => {
    const { onAnswer } = deal([gate]);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Two\nlines' } });
    await click(button(/^Other/));
    expect(field()?.value).toBe('Two lines');
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    write('Only the front');
    await press('Escape');
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Only the front');
    await click(button(/^Other/));
    await click(button(/^Yes/));
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith(gate, { optionId: 'yes', text: 'Only the front' });
  });

  it('takes digits and S as text, counts near the limit, and does not send past it', async () => {
    const { onAnswer } = deal([gate]);
    await click(button(/^Other/));
    await press('1');
    await press('s');
    expect(heading().textContent).toBe('Paint the gate?');
    write('x'.repeat(449));
    expect(screen.queryByText(/characters/)).toBeNull();
    write('x'.repeat(501));
    expect(screen.getByText('501 of 500 characters')).toBeTruthy();
    expect(field()?.getAttribute('aria-invalid')).toBe('true');
    expect((button(/^Send$/) as HTMLButtonElement).disabled).toBe(true);
    await press('Enter');
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it('moves cards in only for people who have not asked for less motion', () => {
    const card = () => document.querySelector<HTMLElement>('.deck__card');
    deal([gate]);
    expect(card()?.dataset.motion).toBe('slide');
    document.body.innerHTML = '';
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    deal([gate]);
    expect(card()?.dataset.motion).toBeUndefined();
  });
});
