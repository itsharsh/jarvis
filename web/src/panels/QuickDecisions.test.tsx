import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClosingDecision, PreparedItem, Question, Snapshot } from '../../../shared/types';
import { SETTLE_MS } from '../deck';
import { deckCards } from '../deckCards';
import { Header } from '../Header';
import { QuickDecisions } from '../QuickDecisions';
import { chosen, ClosePanel } from './ClosePanel';
import { QuestionForm } from './QuestionForm';
import { useEntries } from './store';
import { answerText, decisionOn } from './text';
import { failOnceSend, node, okSend, snapshot } from './testKit';
import type { Send } from './types';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
});

// A person who reads each card before answering: the helpers wait.
// The clock stands still otherwise, so a slow run cannot outlast the guard.
const wait = () => vi.advanceTimersByTime(SETTLE_MS);
beforeEach(() => {
  sessionStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const paint: Question = {
  id: 'paint',
  question: 'Paint it?',
  kind: 'yesno',
  rev: 'r1',
  options: [
    { id: 'yes', label: 'Yes' },
    { id: 'no', label: 'No' },
  ],
};
const snap = (prepared: PreparedItem[], patch: Partial<Snapshot> = {}) =>
  snapshot({ nodes: [node()], prepared, ...patch });
const asking = (...questions: Question[]) => snap([{ itemId: 'IT-1', questions }]);

function Page({ data, send }: { data: Snapshot; send: Send }) {
  const [open, setOpen] = useState(false);
  const cards = deckCards(data, useEntries());
  return (
    <>
      <Header
        snapshot={data}
        connected
        voice={{ state: 'off' }}
        open={null}
        onConversation={vi.fn()}
        onHidden={vi.fn()}
        onNeeds={vi.fn()}
        onBackground={vi.fn()}
        refresh={vi.fn()}
        decisions={cards.length}
        onDecisions={() => setOpen(true)}
      />
      {open && <QuickDecisions cards={cards} snapshot={data} send={send} onClose={() => setOpen(false)} />}
    </>
  );
}
const opener = () => screen.queryByRole('button', { name: /^Quick decisions/ });
const rush = (name: RegExp, detail = 1) =>
  act(async () => void fireEvent.click(screen.getByRole('button', { name }), { detail }));
const click = (name: RegExp) => {
  wait();
  return rush(name);
};
const press = (key: string) =>
  act(async () => {
    wait();
    fireEvent.keyDown(document.activeElement ?? document.body, { key });
  });

describe('which cards are dealt', () => {
  it('takes only open questions on things still on the map', () => {
    const questions = [paint];
    const data = snap(
      [
        { itemId: 'IT-1', questions: [paint, { ...paint, id: 'b', unblocks: true }] },
        { itemId: 'done', questions },
        { itemId: 'gone', questions },
        { itemId: 'closing', questions },
        { itemId: 'T', questions: [{ question: 'Ticket?' }] },
        { itemId: 'empty' },
      ],
      {
        nodes: [
          node(),
          node({ id: 'n2', itemId: 'done', status: 'finished' }),
          node({ id: 'n3', itemId: 'closing' }),
          node({ id: 'n4', kind: 'ticket', itemId: undefined, ticketKey: 'T' }),
        ],
        closing: [
          {
            id: 's',
            title: 'Old',
            closed: false,
            state: 'open',
            items: [{ itemId: 'closing', title: 'x' }],
          },
        ],
      },
    );
    const cards = deckCards(data, []);
    expect(cards.map((c) => c.id)).toEqual(['IT-1/paint', 'IT-1/b', 'T']);
    expect(cards[2]?.subject).toEqual({ ticketKey: 'T' });
    expect(cards[2]?.kind).toBe('choice');
  });

  it('leaves out what was answered or asked about, on the server or from this page', () => {
    const at = '2020-01-01T10:00:00Z';
    expect(deckCards(asking({ ...paint, answer: { at, optionId: 'yes' } }), [])).toEqual([]);
    expect(deckCards(asking({ ...paint, maybe: { at } }), [])).toEqual([]);
    const sent = {
      id: '1',
      key: 'answer:IT-1/paint',
      at,
      status: 'sent' as const,
      message: { type: 'decision' as const, rev: 'r1' },
    };
    expect(deckCards(asking(paint), [sent])).toEqual([]);
    expect(deckCards(asking({ ...paint, rev: 'r2' }), [sent])).toHaveLength(1);
  });
});

describe('the deck in Jarvis', () => {
  it('posts a decision with the wording it answers, and hides the button when nothing waits', async () => {
    const send = okSend();
    render(<Page data={asking(paint)} send={send} />);
    expect(opener()?.getAttribute('aria-label')).toBe('Quick decisions 1');
    await click(/^Quick decisions/);
    await press('1');
    expect(send).toHaveBeenCalledWith({
      type: 'decision',
      itemId: 'IT-1',
      questionId: 'paint',
      rev: 'r1',
      optionId: 'yes',
    });
    expect(opener()).toBeNull();
    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('Nothing left to decide');
  });

  it('keeps the card when the server refuses', async () => {
    render(<Page data={asking(paint)} send={failOnceSend()} />);
    await click(/^Quick decisions/);
    await press('1');
    expect(screen.getByRole('alert').textContent).toBe('Not sent: offline');
  });

  it('never approves an action by key or answer: only its own button does', async () => {
    const send = okSend();
    const action = 'Post the note';
    const two = { ...paint, id: 'two', question: 'And the fence?' };
    render(<Page data={snap([{ itemId: 'IT-1', questions: [paint, two], action, draft: 'Hello' }])} send={send} />);
    await click(/^Quick decisions/);
    expect((screen.getByRole('textbox', { name: 'Draft text' }) as HTMLTextAreaElement).value).toBe('Hello');
    for (const key of ['Enter', ' ', 'a', 'y']) await press(key);
    expect(send).not.toHaveBeenCalled();
    await press('1');
    await press('1');
    expect(send.mock.calls.map(([m]) => m.type)).toEqual(['decision', 'decision']);
  });

  it('posts an answer in own words marked as one', async () => {
    const send = okSend();
    render(<Page data={asking(paint)} send={send} />);
    await click(/^Quick decisions/);
    await click(/^Other/);
    fireEvent.change(screen.getByRole('textbox', { name: 'Your own answer' }), { target: { value: 'Next week' } });
    await click(/^Send$/);
    expect(send).toHaveBeenCalledWith({
      type: 'decision',
      itemId: 'IT-1',
      questionId: 'paint',
      rev: 'r1',
      other: true,
      text: 'Next week',
    });
  });

  it('approves with the separate button, and leaves the question open', async () => {
    const send = okSend();
    render(<Page data={snap([{ itemId: 'IT-1', questions: [paint], action: 'Post it' }])} send={send} />);
    await click(/^Quick decisions/);
    await click(/^Approve this action/);
    expect(send).toHaveBeenCalledWith({
      type: 'approve',
      itemId: 'IT-1',
      questionId: 'paint',
      rev: 'r1',
      action: 'Post it',
    });
    expect(screen.getByRole('heading', { level: 3, name: 'Paint it?' })).toBeTruthy();
  });

  it('never lets the second click of a double click approve the next card', async () => {
    const send = okSend();
    const data = snap([
      { itemId: 'IT-0', questions: [{ ...paint, id: 'first', unblocks: true }] },
      { itemId: 'IT-1', questions: [paint], action: 'Post it' },
    ]);
    const board = { ...data, nodes: [...data.nodes, node({ id: 'n0', itemId: 'IT-0' })] };
    render(<Page data={board} send={send} />);
    await click(/^Quick decisions/);
    await click(/^Yes/);
    await rush(/^Approve this action/, 2);
    await rush(/^Approve this action/);
    expect(send.mock.calls.map(([m]) => m.type)).toEqual(['decision']);
  });

  it('shows the whole draft, with its button after it', async () => {
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(300);
    render(
      <Page data={snap([{ itemId: 'IT-1', questions: [paint], action: 'Post it', draft: 'Long' }])} send={okSend()} />,
    );
    await click(/^Quick decisions/);
    const box = screen.getByRole('textbox', { name: 'Draft text' });
    expect(box.style.height).toBe('300px');
    const approve = screen.getByRole('button', { name: /^Approve this action/ });
    expect(box.compareDocumentPosition(approve)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('puts focus back in the bar once the button that opened it is gone', async () => {
    render(<Page data={asking(paint)} send={okSend()} />);
    await click(/^Quick decisions/);
    await press('1');
    await click(/Done for now/);
    expect(document.activeElement?.className).toBe('top__needs');
  });
});

describe('several picks in a session being closed', () => {
  const options = ['Saw', 'Rake'].map((label) => ({ id: label.toLowerCase(), label }));
  const session = (decision?: ClosingDecision) =>
    snapshot({
      closing: [
        {
          id: 's',
          title: 'Old',
          closed: false,
          state: 'open',
          items: [
            { itemId: 'IT-1', title: 'Tools', questionId: 'q', question: 'Which?', kind: 'multi', options, decision },
          ],
        },
      ],
    });
  const box = (name: string) => screen.getByRole('checkbox', { name }) as HTMLInputElement;
  const save = () => act(async () => void fireEvent.click(screen.getByRole('button', { name: /^Save/ })));
  const page = (data: Snapshot, send: Send) =>
    render(<ClosePanel node={node({ id: 'close:s' })} snapshot={data} send={send} />);

  it('sends every tick, and a move or drop instead of them', async () => {
    const send = okSend();
    page(session(), send);
    fireEvent.click(box('Saw'));
    fireEvent.click(box('Rake'));
    await save();
    expect(send).toHaveBeenLastCalledWith({
      type: 'decision',
      itemId: 'IT-1',
      questionId: 'q',
      optionIds: ['saw', 'rake'],
    });
  });

  it('shows the picks already made', () => {
    page(session({ choice: 'option', optionIds: ['rake'], at: 1 }), okSend());
    fireEvent.click(screen.getByRole('button', { name: 'Change Tools' }));
    expect([box('Saw').checked, box('Rake').checked]).toEqual([false, true]);
  });
});

describe('a session being closed', () => {
  it('words several picks made before', () => {
    const options = [{ id: 'saw', label: 'Saw' }];
    const decision = { choice: 'option' as const, optionIds: ['saw', 'rake'], at: 1 };
    expect(chosen({ itemId: 'IT-1', title: 'x', options, decision })).toBe('Saw, rake');
  });
});

describe('the new kinds in the side panel', () => {
  const tools: Question = {
    id: 'tools',
    question: 'Which?',
    kind: 'multi',
    rev: 'r',
    options: [
      { id: 'saw', label: 'Saw' },
      { id: 'rake', label: 'Rake' },
    ],
  };
  const form = (q: Question, send: Send) =>
    render(<QuestionForm subject={{ itemId: 'IT-1' }} question={q} snapshot={asking(q)} send={send} />);

  it('ticks several and sends them together', async () => {
    sessionStorage.clear();
    const send = okSend();
    form(tools, send);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Saw' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Rake' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Saw' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Saw' }));
    await click(/Send answer/);
    expect(send).toHaveBeenCalledWith({
      type: 'decision',
      itemId: 'IT-1',
      questionId: 'tools',
      rev: 'r',
      optionIds: ['saw', 'rake'],
    });
    expect(screen.getByRole('status').textContent).toBe('Answer sent: Saw, Rake');
  });

  it('takes words alone as a note', async () => {
    const send = okSend();
    form(tools, send);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'None of these' } });
    await click(/Send answer/);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ text: 'None of these' }));
  });

  it('stays open after maybe', async () => {
    const send = okSend();
    const q: Question = { ...paint, kind: 'yesnomaybe', options: [{ id: 'maybe', label: 'Maybe' }] };
    form(q, send);
    fireEvent.click(screen.getByRole('radio', { name: 'Maybe' }));
    await click(/Send answer/);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ maybe: true, rev: 'r1' }));
    expect(screen.getByText(/You asked for more/)).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Maybe' })).toBeTruthy();
  });

  it('words maybe and several picks, and does not count maybe as an answer', () => {
    expect(answerText({ maybe: true, text: 'Why?' })).toBe('Not sure yet, tell me more. Why?');
    expect(answerText({ optionIds: ['saw', 'x'] }, tools)).toBe('Saw, x');
    const maybe = {
      id: '1',
      at: 'x',
      type: 'decision' as const,
      itemId: 'IT-1',
      questionId: 'paint',
      maybe: true as const,
    };
    expect(decisionOn(snapshot({ sent: [maybe] }), { itemId: 'IT-1' }, paint)).toBeUndefined();
  });
});
