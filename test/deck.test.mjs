import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { cli, createChannel, InputError, validate } from '../channel.mjs';
import { MAX_OTHER, oneLine } from '../entry.mjs';
import { closingSessions } from '../closing.mjs';
import { createConsole } from '../server.mjs';
import { readAnswers, refuseAnswer, toSnapshot } from '../snapshot.mjs';

async function channelIn(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'deck-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return createChannel({ dir: path.join(root, 'data') });
}

const entry = {
  questions: [
    { id: 'colour', question: 'Which colour?', options: ['Red', 'Blue'] },
    { id: 'gate', question: 'Paint the gate?', kind: 'yesno', unblocks: true },
    { id: 'shed', question: 'Move the shed?', kind: 'yesnomaybe', options: [{ id: 'yes', detail: 'This week' }] },
    { id: 'tools', question: 'Which tools?', kind: 'multi', options: ['Saw', 'Rake', 'Hoe'] },
  ],
};
const items = { A1: entry };
const questions = (all = items, answers = []) => readAnswers(all, answers).asked.get('A1');
const rev = (id) => questions().find((q) => q.id === id).rev;
const about = (id) => ({ type: 'decision', itemId: 'A1', questionId: id, rev: rev(id) });

test('a question gets its kind, its own options and a stamp of its wording', () => {
  const [colour, gate, shed, tools] = questions();
  assert.deepEqual([colour.kind, gate.kind, shed.kind, tools.kind], [undefined, 'yesno', 'yesnomaybe', 'multi']);
  assert.equal(gate.unblocks, true);
  assert.equal(colour.unblocks, undefined);
  assert.deepEqual(gate.options, [
    { id: 'yes', label: 'Yes' },
    { id: 'no', label: 'No' },
  ]);
  assert.deepEqual(
    shed.options.map((o) => [o.id, o.detail]),
    [
      ['yes', 'This week'],
      ['no', undefined],
      ['maybe', undefined],
    ],
  );
  const reworded = { A1: { ...entry, action: 'Post it' } };
  assert.notEqual(questions(reworded)[1].rev, gate.rev);
  const odd = questions({ A1: { question: 'Odd?', kind: 'dial' } });
  assert.equal(odd[0].kind, undefined);
});

test('the wire format takes several options and maybe, and nothing that muddles them', () => {
  const base = { type: 'decision', itemId: 'A1' };
  for (const good of [
    { ...base, questionId: 'q', optionIds: ['Saw', 'Rake'], rev: 'abc' },
    { ...base, questionId: 'q', maybe: true, rev: 'abc', text: 'Why?' },
    { ...base, optionId: 'Red' },
  ])
    assert.deepEqual(validate(good), good);
  for (const bad of [
    { ...base, optionIds: [] },
    { ...base, optionIds: 'Saw' },
    { ...base, optionIds: ['Saw', 'Saw'] },
    { ...base, optionIds: [1] },
    { ...base, optionIds: ['a\nb'] },
    { ...base, optionIds: Array.from({ length: 13 }, (_, i) => `o${i}`) },
    { ...base, optionIds: ['Saw'], optionId: 'Saw' },
    { ...base, maybe: false, text: 'x' },
    { ...base, maybe: true, rev: 'abc' },
    { ...base, maybe: true, questionId: 'q' },
    { ...base, maybe: true, questionId: 'q', rev: 'abc', optionId: 'yes' },
    { ...base, optionId: 'Red', rev: 'a b' },
    { type: 'approve', itemId: 'A1', action: 'Post it', optionIds: ['yes'] },
    { type: 'approve', itemId: 'A1', action: 'Post it', maybe: true },
    { type: 'message', text: 'x', rev: 'abc' },
  ])
    assert.throws(() => validate(bad), InputError, JSON.stringify(bad));
});

test('an answer in own words is kept as one line that a "|" separated file can hold', () => {
  for (const [typed, kept] of [
    ['  Paint it green  ', 'Paint it green'],
    ['Green | blue|red', 'Green / blue/red'],
    ['one\ntwo\r\n\tthree\u2028four\u0085five\0six', 'one two three four five six'],
    ['50% "off" \\ हाँ 👍', '50% "off" \\ हाँ 👍'],
    [' \n\t ', ''],
  ])
    assert.equal(oneLine(typed), kept);

  const base = { type: 'decision', itemId: 'A1', questionId: 'q', rev: 'abc', other: true };
  assert.deepEqual(validate({ ...base, text: 'a\n2026-01-01 | Q9 | yes |' }).text, 'a 2026-01-01 / Q9 / yes /');
  assert.deepEqual(validate({ ...base, optionIds: ['Saw'], text: 'x' }).optionIds, ['Saw']);
  assert.equal(validate({ ...base, text: ` ${'x'.repeat(MAX_OTHER)} ` }).text.length, MAX_OTHER);
  // A note keeps its own shape.
  assert.equal(validate({ ...base, other: undefined, text: 'a\n|b' }).text, 'a\n|b');
  for (const bad of [
    base,
    { ...base, text: ' \n ' },
    { ...base, text: 'x'.repeat(MAX_OTHER + 1) },
    { ...base, text: ['x'] },
    { ...base, text: 'x', other: 'yes' },
    { ...base, text: 'x', other: false },
    { ...base, text: 'x', rev: undefined },
    { ...base, text: 'x', questionId: undefined },
    { ...base, text: 'x', optionId: 'Red' },
    { ...base, text: 'x', maybe: true },
    { type: 'message', text: 'x', other: true },
    { type: 'approve', itemId: 'A1', action: 'Post it', questionId: 'q', rev: 'abc', text: 'x', other: true },
  ])
    assert.throws(() => validate(bad), InputError, JSON.stringify(bad));
});

test('every id must belong to the question as it is filed now', () => {
  const ok = (e) => assert.equal(refuseAnswer(items, e), undefined, JSON.stringify(e));
  const no = (e) => assert.match(refuseAnswer(items, e) ?? '', /changed this question/, JSON.stringify(e));
  ok({ ...about('colour'), optionId: 'Red' });
  ok({ ...about('gate'), optionId: 'yes' });
  ok({ ...about('shed'), maybe: true });
  ok({ ...about('tools'), optionIds: ['Saw', 'Hoe'] });
  ok({ ...about('tools'), optionId: 'Saw' });
  ok({ type: 'decision', itemId: 'A1', text: 'Just words' });
  ok({ type: 'decision', ticketKey: 'A1', questionId: 'colour', optionId: 'Blue' }); // an old line, without a stamp
  for (const id of ['colour', 'gate', 'shed', 'tools']) ok({ ...about(id), other: true, text: 'x' });
  ok({ ...about('tools'), other: true, optionIds: ['Saw'], text: 'x' });
  no({ ...about('gate'), other: true, optionIds: ['yes'], text: 'x' });
  no({ ...about('gate'), other: true, text: 'x', questionId: 'gone' });
  no({ ...about('gate'), other: true, text: 'x', rev: 'stale' });
  no({ ...about('colour'), optionId: 'Green' }); // forged
  no({ ...about('colour'), optionIds: ['Red'] }); // not a multi question
  no({ ...about('tools'), optionIds: ['Saw', 'Axe'] });
  no({ ...about('gate'), maybe: true });
  no({ ...about('shed'), optionId: 'maybe' }); // "maybe" is never a choice
  no({ ...about('gate'), optionId: 'yes', rev: 'stale' });
  no({ type: 'decision', itemId: 'A1', questionId: 'gone', text: 'x' });
  no({ type: 'decision', itemId: 'A2', optionId: 'yes' });
  no({ type: 'decision', itemId: 'A1', optionId: 'Red' }); // which of the four?
});

test('maybe keeps the question open, takes back a yes, and lapses when the question changes', () => {
  const action = 'Post it';
  const all = { A1: { ...entry.questions[2], action } };
  const [q] = questions(all);
  const line = (patch, at) => ({ type: 'decision', itemId: 'A1', questionId: q.id, rev: q.rev, at, ...patch });
  const yes = line({ optionId: 'yes' }, 1);
  const maybe = line({ maybe: true, text: 'Why?' }, 2);
  const read = readAnswers(all, [yes, maybe]);
  assert.equal(read.asked.get('A1')[0].answer, undefined);
  assert.equal(read.asked.get('A1')[0].maybe.text, 'Why?');
  assert.ok(!read.done.has('A1'));
  const changed = { A1: { ...all.A1, context: 'More detail' } };
  const [after] = questions(changed, [yes, maybe]);
  assert.deepEqual([after.answer, after.maybe], [undefined, undefined]);
  assert.equal(questions(all, [maybe, line({ optionId: 'no' }, 3)])[0].answer.optionId, 'no');
});

test('several options are one answer, and never an approval', () => {
  const action = 'Post it';
  const all = { A1: { ...entry.questions[3], action } };
  const [q] = questions(all);
  const picks = { type: 'decision', itemId: 'A1', questionId: q.id, optionIds: ['Saw', 'Hoe'], at: 1 };
  const read = readAnswers(all, [picks]);
  assert.deepEqual(read.asked.get('A1')[0].answer.optionIds, ['Saw', 'Hoe']);
  assert.ok(!read.done.has('A1'), 'the action is still waiting for its approval');
  const s = toSnapshot({
    nodes: [],
    items: all,
    answers: [picks],
    messages: [{ ...picks, id: '1', from: 'user' }],
    now: 2,
  });
  assert.equal(s.prepared[0].approved, undefined);
  assert.deepEqual(s.sent[0].optionIds, ['Saw', 'Hoe']);
});

test('a session to close counts several picks, ignores maybe and does not offer it', () => {
  const session = { id: 's', title: 'Old work', itemIds: ['A1'], decided: {}, state: 'open' };
  const run = (all, answers) =>
    closingSessions({
      sessions: [session],
      items: all,
      answers,
      questions: () => questions(all),
      title: (id) => id,
    })[0];
  const shed = { A1: entry.questions[2] };
  const maybe = { type: 'decision', itemId: 'A1', maybe: true, text: 'Why?', at: 1 };
  assert.equal(run(shed, [maybe]).items[0].decision, undefined);
  assert.deepEqual(
    run(shed, []).items[0].options.map((o) => o.id),
    ['yes', 'no'],
  );
  const tools = { A1: entry.questions[3] };
  const picks = { type: 'decision', itemId: 'A1', optionIds: ['Saw', 'Hoe'], at: 1 };
  assert.deepEqual(run(tools, [picks]).items[0].decision.optionIds, ['Saw', 'Hoe']);
});

test('the inbox refuses a stale or forged answer and keeps the good ones', async (t) => {
  const channel = await channelIn(t);
  await channel.ask('A1', entry);
  const app = createConsole({ scan: async () => ({}), roots: [], channel, tickMs: 60_000 });
  t.after(() => app.stop());
  const srv = http.createServer(app.handle);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => srv.close());
  const origin = `http://127.0.0.1:${srv.address().port}`;
  const controller = new AbortController();
  const events = await fetch(`${origin}/events`, { signal: controller.signal });
  const { value } = await events.body.getReader().read();
  const token = /data: (\w+)/.exec(Buffer.from(value).toString())[1];
  controller.abort();
  const post = async (body) => {
    const res = await fetch(`${origin}/inbox`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', 'x-jarvis-token': token },
      body: JSON.stringify(body),
    });
    return res.status;
  };
  assert.equal(await post({ ...about('tools'), optionIds: ['Saw', 'Axe'] }), 409);
  assert.equal(await post({ type: 'approve', itemId: 'A1', action: 'Post it', optionIds: ['yes'] }), 400);
  assert.equal(await post({ ...about('shed'), maybe: true }), 201);
  assert.equal(await post({ ...about('tools'), optionIds: ['Saw'] }), 201);
  assert.equal(await post({ type: 'decision', itemId: 'A1', questionId: 'colour', optionId: 'Red' }), 201);
  const own = { ...about('gate'), other: true, text: 'Only the\nfront | not the back' };
  assert.equal(await post({ ...own, questionId: 'gone' }), 409);
  assert.equal(await post({ ...own, text: ' ' }), 400);
  assert.equal(await post({ ...own, text: 'x'.repeat(501) }), 400);
  assert.equal(await post(own), 201);
  await channel.ask('A1', { ...entry, draft: 'A new text' });
  assert.equal(await post({ ...about('gate'), optionId: 'yes' }), 409);
  const { answers } = await channel.read();
  assert.equal(answers.length, 4);
  assert.equal(answers[3].text, 'Only the front / not the back');
  assert.ok(answers.every((a) => a.type === 'decision'));
});

test('an approval sent with its question is refused once that question has changed', async (t) => {
  const channel = await channelIn(t);
  const asked = { questions: [{ id: 'gate', question: 'Paint the gate?', kind: 'yesno' }], action: 'Post it' };
  await channel.ask('A1', asked);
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
  while (!seen.includes('"prepared":[{')) seen += Buffer.from((await reader.read()).value).toString();
  const token = /data: (\w+)/.exec(seen)[1];
  const post = async (body) => {
    const res = await fetch(`${origin}/inbox`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', 'x-jarvis-token': token },
      body: JSON.stringify(body),
    });
    return [res.status, (await res.json()).error];
  };
  const [{ rev: shown }] = readAnswers({ A1: asked }, []).asked.get('A1');
  const approve = { type: 'approve', itemId: 'A1', action: 'Post it', questionId: 'gate', rev: shown };
  // Same action, reworded question: what was on screen is not what is asked now.
  await channel.ask('A1', { ...asked, questions: [{ ...asked.questions[0], question: 'Paint it red?' }] });
  assert.deepEqual(await post(approve), [409, 'Jarvis has changed this question; check it again']);
  await channel.ask('A1', asked);
  assert.equal((await post(approve))[0], 201);
});

test('an entry is refused when its new fields would not work on the page', async (t) => {
  const channel = await channelIn(t);
  const ask = (e) => cli(['ask', 'A1'], [JSON.stringify(e)], channel);
  await ask(entry);
  await ask({ question: 'Sure?', kind: 'yesno' });
  await ask({ question: 'Old style, anything goes?'.repeat(20), options: [] });
  await ask({ question: 'Sure?', kind: 'choice', unblocks: false });
  const multi = (options) => ({ question: 'Which?', kind: 'multi', options });
  for (const bad of [
    { question: 'x', kind: 'dial' },
    { question: 'x', unblocks: 'yes' },
    { kind: 'yesno' },
    { question: 'x'.repeat(301), kind: 'yesno' },
    { question: 'x\ny', kind: 'yesno' },
    { question: 'x', kind: 'yesno', context: 'x'.repeat(4001) },
    { question: 'x', kind: 'yesno', options: [{ id: 'maybe' }] },
    { question: 'x', kind: 'yesno', options: 'yes' },
    { question: 'x', kind: 'multi' },
    multi(['one']),
    multi(Array.from({ length: 13 }, (_, i) => `o${i}`)),
    multi(['a', 'a']),
    multi(['a', 'x'.repeat(81)]),
    multi(['a', 1]),
    multi(['a', null]),
    multi(['a', { id: 'b', detail: 'x'.repeat(601) }]),
    multi(['a', { id: 'b', label: 'x'.repeat(301) }]),
    { questions: {} },
    { questions: [{ question: 'x', kind: 'dial' }] },
  ])
    await assert.rejects(ask(bad), InputError, JSON.stringify(bad));
});
