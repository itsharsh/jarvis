import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { cli, createChannel, InputError, validate } from '../channel.mjs';
import { closingSessions } from '../closing.mjs';
import { createConsole } from '../server.mjs';
import { readAnswers, refuseAnswer, toSnapshot } from '../snapshot.mjs';

const url = 'https://wiki.example/garden-guide';
const trays = {
  id: 'trays',
  question: 'Add the seed trays to the garden guide?',
  kind: 'docupdate',
  target: { title: 'Garden guide', url },
  current: 'Sow in spring.',
  proposed: 'Sow in trays in March.\r\nPlant out in May.',
  note: 'The guide does not mention trays.',
  place: 'After “Sowing”',
};
// The host is not the one that is read first, or a password is in the address.
const disguised = [
  'https://wiki.example@evil.example/g',
  'https://user:pw@wiki.example',
  'https://@wiki.example/g',
  'https:///wiki.example@evil.example/g',
  'https:wiki.example',
];
const action = 'Publish this text to “Garden guide”';
const asks = (items, answers = []) => readAnswers(items, answers).asked.get('A1');
const items = { A1: { questions: [trays] } };
const [asked] = asks(items);
const publish = {
  type: 'approve',
  itemId: 'A1',
  questionId: 'trays',
  rev: asked.rev,
  action,
  target: url,
  place: 'After “Sowing”',
  text: '  Sow in trays.\n',
};

async function channelIn(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'docupdate-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return createChannel({ dir: path.join(root, 'data') });
}

/** A console on a free port that has read its first snapshot, and a way to post to its inbox. */
async function consoleOn(t, channel) {
  const app = createConsole({
    scan: async () => ({ sessions: [], problems: [], spend: { today: 0, agents: [] } }),
    roots: [],
    channel,
    tickMs: 60_000,
  });
  t.after(() => app.stop());
  const srv = http.createServer(app.handle);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => srv.close());
  const origin = `http://127.0.0.1:${srv.address().port}`;
  const controller = new AbortController();
  t.after(() => controller.abort());
  const reader = (await fetch(`${origin}/events`, { signal: controller.signal })).body.getReader();
  let seen = '';
  while (!seen.includes('"prepared":[')) seen += Buffer.from((await reader.read()).value).toString();
  const token = /data: (\w+)/.exec(seen)[1];
  return async (body) => {
    const res = await fetch(`${origin}/inbox`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', 'x-jarvis-token': token },
      body: JSON.stringify(body),
    });
    const { error } = await res.json();
    return error ? [res.status, error] : [res.status];
  };
}

test('a document update reaches the page with its target, texts and actions', () => {
  assert.deepEqual(asked.doc, {
    target: trays.target,
    current: trays.current,
    proposed: 'Sow in trays in March.\nPlant out in May.', // as a text box shows it
    note: trays.note,
    place: trays.place,
    action,
  });
  assert.deepEqual(
    asked.options.map((o) => [o.id, o.label]),
    [
      ['publish', 'Publish this text'],
      ['covered', 'Already covered'],
      ['keep', 'Keep as is'],
      ['skip', "Don't update"],
    ],
  );
  const [few] = asks({ A1: { ...trays, actions: ['skip', 'publish'] } });
  assert.deepEqual(
    few.options.map((o) => o.id),
    ['skip', 'publish'],
  );
  const [other] = asks({ A1: { questions: [{ ...trays, proposed: 'Something else' }] } });
  assert.notEqual(other.rev, asked.rev);
});

test('one written by hand that does not hold up is an ordinary question, never a link', () => {
  const [q] = asks({ A1: { ...trays, target: { title: 'x', url: 'javascript:alert(1)' } } });
  assert.deepEqual([q.doc, q.options], [undefined, undefined]);
});

test('ask refuses a document update the page could not show or send', async (t) => {
  const channel = await channelIn(t);
  const ask = (patch) => cli(['ask', 'A1'], [JSON.stringify({ questions: [{ ...trays, ...patch }] })], channel);
  await ask({});
  await ask({ target: { title: 'Guide', url: 'http://wiki.example:8080/@me/a?b=c@d#e' }, proposed: 'x'.repeat(4000) });
  await ask({ actions: ['covered'], current: undefined, note: undefined, place: undefined });
  for (const bad of [
    { question: '' },
    { target: undefined },
    { target: url },
    { target: { title: '', url } },
    { target: { title: 'x'.repeat(201), url } },
    ...[
      'ftp://wiki.example',
      'javascript:alert(1)',
      'wiki',
      7,
      'https://wiki.example/a b',
      undefined,
      ...disguised,
    ].map((to) => ({
      target: { title: 'Guide', url: to },
    })),
    { target: { title: 'Guide', url: `https://wiki.example/${'x'.repeat(1000)}` } },
    { proposed: undefined },
    { proposed: ' \n' },
    { proposed: 'x'.repeat(4001) },
    { current: 'x'.repeat(4001) },
    { current: 7 },
    { note: 'x'.repeat(4001) },
    { place: 'two\nlines' },
    { place: 'x'.repeat(301) },
    { actions: [] },
    { actions: 'publish' },
    { actions: ['publish', 'publish'] },
    { actions: ['publish', 'burn'] },
    { options: ['Yes', 'No'] },
  ])
    await assert.rejects(ask(bad), InputError, JSON.stringify(bad).slice(0, 80));
});

test('the wire format carries a target only on a complete approval', () => {
  assert.deepEqual(validate(publish), publish);
  for (const bad of [
    { ...publish, target: 'javascript:alert(1)' },
    { ...publish, target: { url } },
    ...disguised.map((target) => ({ ...publish, target })),
    { ...publish, place: 'two\nlines' },
    { ...publish, place: 7 },
    { ...publish, text: ' \n' },
    { ...publish, text: 'x'.repeat(4001) },
    { ...publish, rev: undefined },
    { ...publish, questionId: undefined },
    { ...publish, target: undefined }, // a place on nothing
    { type: 'decision', itemId: 'A1', optionId: 'keep', target: url },
    { type: 'decision', itemId: 'A1', optionId: 'keep', place: 'Top' },
  ])
    assert.throws(() => validate(bad), InputError, JSON.stringify(bad).slice(0, 80));
});

test('publishing is never a decision, and only offered actions are taken', () => {
  const answer = (optionId, all = items) =>
    refuseAnswer(all, { type: 'decision', itemId: 'A1', questionId: 'trays', optionId });
  assert.equal(answer('covered'), undefined);
  assert.match(answer('publish'), /changed this question/);
  assert.match(answer('burn'), /changed this question/);
  const own = { type: 'decision', itemId: 'A1', questionId: 'trays', other: true, text: 'Later' };
  assert.match(refuseAnswer(items, own), /changed this question/);
  assert.match(answer('covered', { A1: { questions: [{ ...trays, actions: ['publish', 'keep'] }] } }), /changed/);
});

test('publishing stores the text exactly as it was shown, once', async (t) => {
  const channel = await channelIn(t);
  await channel.ask('A1', items.A1);
  const post = await consoleOn(t, channel);
  const [first, second] = await Promise.all([post(publish), post({ ...publish, text: 'Other words' })]);
  assert.deepEqual(first, [201]);
  assert.deepEqual(second, [409, 'you have already answered this']);
  const keep = { type: 'decision', itemId: 'A1', optionId: 'keep' };
  assert.deepEqual(await post(keep), [409, 'you have already answered this']);
  const { answers } = await channel.read();
  assert.equal(answers.length, 1);
  const { id, at, from, ...stored } = answers[0];
  assert.ok(id && at && from);
  assert.deepEqual(stored, publish);
});

test('publishing is refused when anything on the card is not what is filed now', async (t) => {
  const channel = await channelIn(t);
  await channel.ask('A1', items.A1);
  const post = await consoleOn(t, channel);
  const changed = [409, 'Jarvis has changed this question; check it again'];
  // The text on file changes just before the click: the page has not heard of it yet.
  await channel.ask('A1', { questions: [{ ...trays, proposed: 'Sow in April.' }] });
  assert.deepEqual(await post(publish), changed);
  await channel.ask('A1', { questions: [{ ...trays, actions: ['covered'] }] });
  const [few] = asks({ A1: { questions: [{ ...trays, actions: ['covered'] }] } });
  assert.deepEqual(await post({ ...publish, rev: few.rev }), changed);
  await channel.ask('A1', items.A1);
  for (const patch of [
    { target: 'https://wiki.example/other' },
    { action: 'Publish this text to “Other”' },
    { questionId: 'gone' },
    { itemId: 'A2' },
  ])
    assert.deepEqual(await post({ ...publish, ...patch }), changed, JSON.stringify(patch));
  // Without a target it is an approval of the item's own action, and there is none.
  const { target, place, ...bare } = publish;
  assert.ok(target && place);
  assert.equal((await post(bare))[0], 409);
  await post({ type: 'decision', itemId: 'A1', questionId: 'trays', rev: asked.rev, optionId: 'covered' });
  assert.deepEqual(await post(publish), [409, 'you have already answered this']);
});

test('an answered update stays answered, and publishing approves nothing else', () => {
  const line = { ...publish, id: '1', at: 5, from: 'user' };
  const [q] = asks(items, [line]);
  assert.deepEqual(q.answer, { at: new Date(5).toISOString(), optionId: 'publish', text: publish.text });
  assert.ok(readAnswers(items, [line]).done.has('A1'));
  const [skipped] = asks(items, [{ type: 'decision', itemId: 'A1', questionId: 'trays', optionId: 'skip', at: 5 }]);
  assert.equal(skipped.answer.optionId, 'skip');
  // An item whose own action happens to read the same still waits for its own approval.
  const both = { A1: { questions: [trays], action } };
  assert.ok(!readAnswers(both, [line]).done.has('A1'));
  const { prepared } = toSnapshot({ nodes: [], items: both, answers: [line], now: 6 });
  assert.equal(prepared[0].approved, undefined);
});

test('a session being closed offers the answers, not publishing', () => {
  const [session] = closingSessions({
    sessions: [{ id: 's', title: 'Old work', itemIds: ['A1'], decided: {}, state: 'open' }],
    items,
    questions: () => [asked],
    title: (id) => id,
  });
  assert.deepEqual(
    session.items[0].options.map((o) => o.id),
    ['covered', 'keep', 'skip'],
  );
});

test('publishing settles the question in a session being closed, for good', () => {
  const line = (more) => ({ ...publish, id: '1', at: 5, from: 'user', ...more });
  const session = (answers, entry = items.A1, more = {}) =>
    closingSessions({
      sessions: [{ id: 's', title: 'Old work', itemIds: ['A1'], decided: {}, state: 'open', ...more }],
      items: { A1: entry },
      answers,
      questions: () => asks({ A1: entry }),
      title: (id) => id,
    })[0];
  const published = { choice: 'option', optionId: 'publish', approved: true, note: publish.text, at: 5 };
  const settled = session([line()]);
  assert.deepEqual(settled.items[0].decision, published);
  assert.deepEqual([settled.state, settled.review], ['checking', true]);
  // Also when it was sent from a ticket, or the question no longer offers it: the server takes no other answer.
  assert.deepEqual(session([line({ itemId: undefined, ticketKey: 'A1' })]).items[0].decision, published);
  assert.deepEqual(session([line()], { questions: [{ ...trays, actions: ['keep'] }] }).items[0].decision, published);
  // Filed without a result, it is still an approval that was given.
  const decided = { A1: { choice: 'option', questionId: 'trays', optionId: 'publish', at: 9 } };
  assert.equal(session([line()], undefined, { decided }).items[0].decision.approved, true);
  // An approval of the item's own action answers no question.
  assert.equal(session([line({ target: undefined })]).items[0].decision, undefined);
  assert.equal(
    session([line()], undefined, { state: 'ready', check: { ok: true, notes: [], at: 4 } }).state,
    'checking',
  );
});

test('the page is told where a text was sent to', () => {
  const { sent } = toSnapshot({ nodes: [], items, messages: [{ ...publish, id: '1', at: 5, from: 'user' }], now: 6 });
  assert.deepEqual([sent[0].target, sent[0].place], [url, publish.place]);
});

test('the example in the README can be filed', async (t) => {
  const readme = await fs.readFile(new URL('../README.md', import.meta.url), 'utf8');
  const example = [...readme.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]).find((b) => b.includes('docupdate'));
  assert.ok(example, 'the README shows no docupdate example');
  await (await channelIn(t)).ask('A1', JSON.parse(example));
});
