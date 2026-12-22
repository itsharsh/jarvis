import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Question, Snapshot } from '../../../shared/types';
import { SETTLE_MS } from '../deck';
import { deckCards } from '../deckCards';
import { QuickDecisions } from '../QuickDecisions';
import { Prepared } from './Prepared';
import { useEntries } from './store';
import { failOnceSend, heldSend, node, okSend, snapshot } from './testKit';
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

let waited = 0;
const now = Date.now.bind(Date);
beforeEach(() => {
  sessionStorage.clear();
  vi.spyOn(Date, 'now').mockImplementation(() => now() + waited);
});

const url = 'http://wiki.example/garden-guide';
const action = 'Publish this text to “Garden guide”';
const trays: Question = {
  id: 'trays',
  question: 'Add the seed trays?',
  context: 'Asked last week.',
  rev: 'r1',
  options: [
    { id: 'publish', label: 'Publish this text' },
    { id: 'covered', label: 'Already covered' },
    { id: 'skip', label: 'Skip for now' },
  ],
  doc: {
    target: { title: 'Garden guide', url },
    current: 'Sow <b>in spring</b>.',
    proposed: 'Sow in trays.',
    note: 'Trays are missing.',
    place: 'After “Sowing”',
    action,
  },
};
const doc = { target: { title: 'Garden guide', url }, proposed: 'Sow in trays.', action };
const bare: Question = { ...trays, doc };
const reworded: Question = { ...trays, rev: 'r2', doc: { ...doc, proposed: 'Sow in pots.' } };
const asking = (...questions: Question[]) => snapshot({ nodes: [node()], prepared: [{ itemId: 'IT-1', questions }] });

function DeckPage({ data, send }: { data: Snapshot; send: Send }) {
  const [open, setOpen] = useState(true);
  const cards = deckCards(data, useEntries());
  return open && <QuickDecisions cards={cards} snapshot={data} send={send} onClose={() => setOpen(false)} />;
}
const Panel = ({ data, send }: { data: Snapshot; send: Send }) => (
  <Prepared subject={{ itemId: 'IT-1' }} snapshot={data} send={send} empty="Nothing" />
);

const rush = (name: string, detail = 1) =>
  act(async () => void fireEvent.click(screen.getByRole('button', { name }), { detail }));
const click = (name: string) => {
  waited += SETTLE_MS;
  return rush(name);
};
const box = (name: string) => screen.getByRole('textbox', { name }) as HTMLInputElement;
const type = (name: string, value: string) => fireEvent.change(box(name), { target: { value } });
const disabled = (name: string) => (screen.getByRole('button', { name }) as HTMLButtonElement).disabled;
const about = { itemId: 'IT-1', questionId: 'trays', rev: 'r1' };

describe.each([
  ['the deck', DeckPage],
  ['the panel', Panel],
])('a document update in %s', (_, Page) => {
  it('shows the page it is for, both texts as plain text, and the actions the entry offers', () => {
    render(<Page data={asking(trays)} send={okSend()} />);
    const link = screen.getByRole('link', { name: 'Garden guide' });
    expect([link.getAttribute('href'), link.getAttribute('rel')]).toEqual([url, 'noreferrer']);
    expect(screen.getByText(url)).toBeTruthy();
    expect(screen.getByText('Sow <b>in spring</b>.')).toBeTruthy();
    expect(screen.getByText('Trays are missing.')).toBeTruthy();
    expect(screen.getByText('Asked last week.')).toBeTruthy();
    expect(box('Text to publish').value).toBe('Sow in trays.');
    expect(box('Where on the page (optional)').value).toBe('After “Sowing”');
    expect(screen.queryByRole('button', { name: 'Keep as is' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send answer' })).toBeNull();
  });

  it('approves exactly the text and target on screen', async () => {
    const send = okSend();
    render(<Page data={asking(trays)} send={send} />);
    type('Text to publish', '  Sow in deep trays.\n');
    type('Where on the page (optional)', ' At the top ');
    await click('Publish this text');
    const text = '  Sow in deep trays.\n';
    expect(send.mock.calls).toEqual([[{ type: 'approve', ...about, action, target: url, place: 'At the top', text }]]);
    expect(screen.queryByRole('button', { name: 'Publish this text' })).toBeNull();
  });

  it('leaves out an empty place, and shows only the parts there are', async () => {
    const send = okSend();
    render(<Page data={asking(bare)} send={send} />);
    expect(screen.queryByText('On the page now')).toBeNull();
    await click('Publish this text');
    expect(send.mock.calls[0]?.[0]).toEqual({ type: 'approve', ...about, action, target: url, text: 'Sow in trays.' });
  });

  it('sends the other actions as decisions, and does not come back', async () => {
    const send = okSend();
    const data = asking(trays);
    const view = render(<Page data={data} send={send} />);
    await click('Skip for now');
    expect(send.mock.calls).toEqual([[{ type: 'decision', ...about, optionId: 'skip' }]]);
    view.rerender(<Page data={asking(trays)} send={send} />);
    expect(screen.queryByRole('button', { name: 'Publish this text' })).toBeNull();
  });

  it('ignores a double click, and a click before anyone could have read it', async () => {
    const { send, finish } = heldSend();
    render(<Page data={asking(trays)} send={send} />);
    await rush('Publish this text');
    waited += SETTLE_MS;
    await rush('Publish this text', 2);
    expect(send).not.toHaveBeenCalled();
    await rush('Publish this text');
    await rush('Publish this text');
    await rush('Already covered');
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => finish());
  });

  it('will not publish nothing, or more than an approval can carry', () => {
    render(<Page data={asking(trays)} send={okSend()} />);
    type('Text to publish', ' \n');
    expect([disabled('Publish this text'), disabled('Already covered')]).toEqual([true, false]);
    type('Text to publish', 'x'.repeat(4001));
    expect(disabled('Publish this text')).toBe(true);
    expect(screen.getByText(/has 4001 characters/)).toBeTruthy();
  });

  it('says why it was not sent, and sends what is on screen the next time', async () => {
    const send = failOnceSend();
    render(<Page data={asking(trays)} send={send} />);
    await click('Publish this text');
    expect(screen.getByRole('alert').textContent).toBe('Not sent: offline');
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    type('Text to publish', 'Second thoughts.');
    await click('Publish this text');
    expect(send.mock.calls[1]?.[0].text).toBe('Second thoughts.');
  });
});

describe('a document update that changes while it is open', () => {
  it('is held in the panel until the new version is asked for', async () => {
    const send = okSend();
    const view = render(<Panel data={asking(trays)} send={send} />);
    view.rerender(<Panel data={asking(reworded)} send={send} />);
    expect(box('Text to publish').value).toBe('Sow in trays.');
    expect([disabled('Publish this text'), disabled('Skip for now')]).toEqual([true, true]);
    await click('Show the new version');
    expect(box('Text to publish').value).toBe('Sow in pots.');
    await rush('Publish this text'); // the hand was still on the button
    expect(send).not.toHaveBeenCalled();
    await click('Publish this text');
    expect(send.mock.calls[0]?.[0]).toMatchObject({ rev: 'r2', text: 'Sow in pots.' });
  });

  it('leaves the deck with a word, never swapped under the cursor', () => {
    const view = render(<DeckPage data={asking(trays)} send={okSend()} />);
    view.rerender(<DeckPage data={asking(reworded)} send={okSend()} />);
    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('This question was reworded');
    expect(screen.queryByRole('button', { name: 'Publish this text' })).toBeNull();
  });
});

describe('after the answer', () => {
  it('shows in the panel what the server has', () => {
    const answer = { at: '2020-01-01T10:00:00Z', optionId: 'publish', text: 'Sow in trays.' };
    render(<Panel data={asking({ ...trays, answer })} send={okSend()} />);
    expect(screen.getByText(/^Answer sent/).textContent).toBe('Answer sent: Publish this text');
    expect(screen.getByText('Sow in trays.')).toBeTruthy();
    expect(deckCards(asking({ ...trays, answer }), [])).toEqual([]);
  });

  it('goes on to the next card, and lets one wait without answering it', async () => {
    const send = okSend();
    const next = { ...trays, id: 'pots', question: 'Add the pots?' };
    render(<DeckPage data={asking(trays, next)} send={send} />);
    await click('Next card');
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('Add the pots?');
    await click('Already covered');
    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('Only skipped cards are left (1)');
  });
});
