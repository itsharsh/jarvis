import test from 'node:test';
import assert from 'node:assert';
import { closingNodes, closingSessions } from '../closing.mjs';
import { validate } from '../channel.mjs';
import { parseSessions } from '../data.mjs';
import { readAnswers, toSnapshot, withFiled } from '../snapshot.mjs';

// Synthetic data only.
const items = { A: { question: 'Keep it?', options: ['yes', 'no'] } };
const questions = (i) =>
  i?.question && [{ question: i.question, options: i.options.map((o) => ({ id: o, label: o })) }];
const list = (decided = {}) =>
  parseSessions(JSON.stringify({ 1: { title: 'Old one', itemIds: ['A', 'B'], state: 'open', decided } }));
const run = (answers = [], decided) =>
  closingSessions({ sessions: list(decided), questions, answers, items, title: (id) => `Item ${id}` })[0];
const line = (type, itemId, at, more = {}) => ({ type, itemId, at, ...more });

test('a half-written or odd sessions file is not read', () => {
  assert.equal(parseSessions('{'), null);
  assert.equal(parseSessions('[]'), null);
  assert.equal(parseSessions('{"1": null}').length, 0);
});

test('an answer on the page counts until the file has it, newest first', () => {
  const answers = [line('decision', 'A', 10, { optionId: 'yes' }), line('drop', 'A', 20), line('move', 'B', 30)];
  assert.deepEqual(
    run(answers).items.map((i) => i.decision.choice),
    ['drop', 'move'],
  );
  assert.equal(run(answers, { A: { choice: 'option', optionId: 'no', at: 40 } }).items[0].decision.optionId, 'no');
});

test('an answer acted on cannot be changed, and one to another question does not count', () => {
  const done = { A: { choice: 'drop', at: 1, result: 'dropped' } };
  assert.equal(run([line('move', 'A', 9)], done).items[0].decision.choice, 'drop');
  assert.equal(run([line('decision', 'A', 9, { optionId: 'maybe' })]).items[0].decision, undefined);
  assert.equal(run().items[1].question, undefined);
});

test('the map has a branch with one node per session that is not closed', () => {
  const session = run([line('drop', 'A', 1)]);
  const [branch, node] = closingNodes([session], 'hub');
  assert.equal(branch.label, 'Sessions to close');
  assert.deepEqual([node.id, node.label, node.meta.note], ['close:1', 'Old one', '1 to decide']);
  assert.deepEqual([branch.meta.note, node.status], ['1 open · 1 needs you', 'waiting']);
  const note = (more) => {
    const [top, one] = closingNodes([{ ...session, items: [], ...more }], 'hub');
    return [top.meta.note, one.meta.note, one.status];
  };
  assert.deepEqual(note({ state: 'checking' }), ['1 open', 'checking', 'none']);
  assert.deepEqual(note({ state: 'checking', review: true }), ['1 open · 1 needs you', 'all decided', 'waiting']);
  assert.deepEqual(note({ state: 'ready' }), ['1 open · 1 needs you', 'ready to close', 'waiting']);
  assert.deepEqual(closingNodes([{ ...session, closed: true }], 'hub'), []);
  assert.deepEqual(closingNodes([], 'hub'), []);
});

test('move and drop need an item', () => {
  assert.throws(() => validate({ type: 'move' }), /itemId/);
  assert.deepEqual(validate({ type: 'drop', itemId: 'A' }), { type: 'drop', itemId: 'A' });
});

const both = [line('drop', 'A', 10), line('drop', 'B', 20)];
const ask = (type, at) => ({ type, sessionId: '1', at });
const filed = (state, check) =>
  parseSessions(
    JSON.stringify({ 1: { title: 'Old one', itemIds: ['A', 'B'], state, check, summary: ['Two dropped'] } }),
  );
const stand = (answers, state = 'open', check) =>
  closingSessions({ sessions: filed(state, check), questions, answers, items, title: (id) => id })[0];

test('the check is asked for once, when nothing is left to decide', () => {
  assert.deepEqual([stand(both.slice(1)).state, stand(both.slice(1)).review], ['open', undefined]);
  assert.deepEqual([stand(both).state, stand(both).review], ['checking', true]);
  assert.equal(stand([...both, ask('review', 30)]).review, undefined);
  assert.equal(stand([...both, ask('review', 30), line('move', 'A', 40)]).review, true);
});

test('a session is ready only on a check newer than every answer, and closes only after it', () => {
  const check = { at: 50, ok: true, notes: [] };
  const ready = stand(both, 'ready', check);
  assert.deepEqual([ready.state, ready.closed, ready.summary], ['ready', false, ['Two dropped']]);
  assert.equal(stand([...both, ask('close', 60)], 'ready', check).closed, true);
  assert.equal(stand([...both, ask('close', 40)], 'ready', check).closed, false);
  const changed = stand([...both, line('move', 'A', 60)], 'ready', check);
  assert.deepEqual([changed.state, changed.review, changed.check], ['checking', true, undefined]);
  assert.equal(stand(both, 'ready', { at: 50, ok: 'yes' }).check.ok, false);
});

test('review and close name a session, and only close can be forced', () => {
  assert.throws(() => validate({ type: 'close' }), /sessionId/);
  assert.throws(() => validate({ type: 'message', text: 'hi', sessionId: '1' }), /session/);
  assert.throws(() => validate({ type: 'review', sessionId: '1', anyway: true }), /anyway/);
  assert.deepEqual(validate({ type: 'close', sessionId: '1', anyway: true }), {
    type: 'close',
    sessionId: '1',
    anyway: true,
  });
});

test('a move, a drop or a filed decision answers the item panel too, and the newest wins', () => {
  const items = { A: { question: 'Which way?', options: ['Left'] } };
  const filed = withFiled(
    [{ type: 'drop', itemId: 'B', at: 2 }],
    [{ decided: { A: { choice: 'option', optionId: 'Left', at: 1 }, C: null } }],
  );
  const first = readAnswers(items, filed);
  assert.equal(first.asked.get('A')[0].answer.optionId, 'Left');
  assert.deepEqual([...first.done].sort(), ['A', 'B']);

  const later = readAnswers(items, [...filed, { type: 'move', itemId: 'A', text: 'next week', at: 3 }]);
  assert.equal(later.asked.get('A')[0].answer.text, 'Move it to a ticket or the Action board. next week');
});

const two = {
  A: {
    question: 'Keep it?',
    options: ['yes', 'no'],
    questions: [
      { id: 'when', question: 'When?', options: ['now', 'later'] },
      { id: 'who', question: 'Who?' },
    ],
  },
};
/** The session as the page gets it, with several questions about its one item. */
const several = (answers, decided = {}) => {
  const sessionList = parseSessions(JSON.stringify({ 1: { title: 'Old one', itemIds: ['A'], decided } }));
  const { closing, nodes } = toSnapshot({
    nodes: [{ id: 'hub', kind: 'hub', label: 'Hub', status: 'none' }],
    sessions: [],
    messages: [],
    answers,
    items: two,
    sessionList,
    now: 100,
  });
  const [session] = closing;
  return { session, note: nodes.find((n) => n.id === 'close:1').meta.note, sessionList };
};
const say = (questionId, optionId, at, more) => line('decision', 'A', at, { questionId, optionId, ...more });
const choices = ({ session }) => session.items.map((i) => i.decision?.optionId ?? i.decision?.note);

test('an item with several questions is decided only when each one is answered', () => {
  const one = several([say('Keep it?', 'yes', 10)]);
  assert.deepEqual(choices(one), ['yes', undefined, undefined]);
  assert.deepEqual([one.session.state, one.session.review, one.note], ['open', undefined, '2 to decide']);

  const all = several([
    say('Keep it?', 'yes', 10),
    say('when', 'later', 20),
    say('who', undefined, 30, { text: 'Me' }),
  ]);
  assert.deepEqual(choices(all), ['yes', 'later', 'Me']);
  assert.deepEqual([all.session.state, all.session.review, all.note], ['checking', true, 'all decided']);
});

test('moving or dropping settles every question at once, until one is answered again', () => {
  const dropped = [say('when', 'now', 10), line('drop', 'A', 20)];
  assert.deepEqual(
    several(dropped).session.items.map((i) => i.decision.choice),
    ['drop'],
  );
  assert.deepEqual(choices(several([...dropped, say('Keep it?', 'no', 30)])), ['no', 'now', undefined]);
});

test('a filed decision counts for its own question, and one without a question for the first', () => {
  const yes = { choice: 'option', optionId: 'yes', at: 10 };
  const first = several([], { A: yes });
  assert.deepEqual(choices(first), ['yes', undefined, undefined]);
  assert.equal(readAnswers(two, withFiled([], first.sessionList, two)).asked.get('A')[0].answer.optionId, 'yes');

  // The first answer is still only on the page, and older than what is filed.
  const later = { choice: 'option', questionId: 'when', optionId: 'later', at: 40, result: 'planned' };
  assert.deepEqual(choices(several([say('Keep it?', 'no', 5)], { A: later })), ['no', 'later', undefined]);
  assert.deepEqual(choices(several([say('when', 'now', 50)], { A: [yes, later] })), ['yes', 'later', undefined]);
});
