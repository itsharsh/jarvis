import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createChannel } from '../channel.mjs';
import { parseFollowups } from '../data.mjs';
import { openFollowups, workingDays } from '../followups.mjs';
import { createConsole } from '../server.mjs';
import { toSnapshot } from '../snapshot.mjs';
import { arrange } from '../work.mjs';

// Synthetic data only.
const day = (d) => new Date(2027, 0, d, 12).getTime(); // 1 January 2027 is a Friday
const NOW = day(13); // Wednesday
const item = (id, extra) => ({ id, title: id, kind: 'reply', waitingFor: 'A teammate', ...extra });
const file = (items) => parseFollowups(JSON.stringify({ at: NOW, items }));

test('followups.json keeps what is usable and only https links', () => {
  assert.equal(parseFollowups('{"items":'), null);
  assert.equal(parseFollowups('{}'), null);
  const list = file([
    item('F1', { kind: 'approval', url: 'https://example.com/1', ticket: 'EX-1' }),
    item('F1'),
    item('no spaces allowed'),
    item('F2', { kind: 'nonsense', url: 'http://example.com', title: ' Two ' }),
    item('F3', { title: '' }),
  ]);
  assert.deepEqual(
    list.map((i) => [i.id, i.title, i.type, i.url, i.ticket]),
    [
      ['F1', 'F1', 'approval', 'https://example.com/1', 'EX-1'],
      ['F2', 'Two', 'other', '', undefined],
    ],
  );
  assert.equal(list.at, NOW);
});

test('working days skip the weekend', () => {
  assert.equal(workingDays(day(1), day(3)), 0);
  assert.equal(workingDays(day(1), day(5)), 2);
  assert.equal(workingDays(day(1), day(6)), 3);
});

test('longest waiting first, with an age and a reminder after three working days', () => {
  const open = openFollowups(
    file([
      item('none'),
      item('new', { since: NOW }),
      item('two', { since: day(11) }),
      item('old', { since: day(8) }),
      item('closed', { since: day(1), done: true }),
    ]),
    [],
    NOW,
  );
  assert.deepEqual(
    open.map((i) => [i.id, i.age, i.remind]),
    [
      ['old', '5 days', true],
      ['two', '2 days', false],
      ['new', 'today', false],
      ['none', '', false],
    ],
  );
});

test('an item let go from the page stays away until it is listed with a later since', () => {
  const answers = [
    { type: 'done', itemId: 'F1', at: day(10) },
    { type: 'done', itemId: 'F2', at: day(10) },
    { type: 'done', itemId: 'F3', at: day(10) },
  ];
  const list = file([item('F1', { since: day(8) }), item('F2'), item('F3', { since: day(12) })]);
  assert.deepEqual(
    openFollowups(list, answers, NOW).map((i) => i.id),
    ['F3'],
  );
});

const tree = (followups) =>
  arrange({
    nodes: [{ id: 'hub', kind: 'hub', title: 'Jarvis' }],
    groups: [],
    closed: new Set(),
    followups,
    now: NOW,
  });

test('one branch with its items one level below; no open items means no branch', () => {
  assert.ok(!tree([]).some((n) => n.kind === 'followups'));
  const nodes = tree(openFollowups(file([item('F1', { since: day(8) })]), [], NOW));
  const shot = toSnapshot({ nodes, now: NOW });
  const [branch] = shot.nodes.filter((n) => n.kind === 'followups');
  const [leaf] = shot.nodes.filter((n) => n.kind === 'followup');
  assert.equal(branch.parentId, 'hub');
  assert.equal(leaf.parentId, branch.id);
  assert.equal(leaf.itemId, 'F1');
  assert.equal(leaf.meta.note, 'A teammate · 5 days · reminder due');
  assert.equal(leaf.meta.remind, true);
  assert.equal(leaf.meta.followup.age, '5 days');
  assert.ok(![branch, leaf].some((n) => n.status === 'waiting'), 'nothing here needs the owner');
});

test('a done answer is kept however many messages follow it', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'followups-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const channel = createChannel({ dir });
  await channel.append({ type: 'done', itemId: 'F1' });
  for (let i = 0; i < 60; i += 1) await channel.append({ type: 'message', text: `message ${i}` });
  const { answers } = await channel.read();
  assert.ok(answers.some((a) => a.type === 'done' && a.itemId === 'F1'));
});

test('a followups.json that stays unreadable is named, and the last good list stays', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'followups-'));
  const target = path.join(dir, 'followups.json');
  fs.writeFileSync(target, JSON.stringify({ at: NOW, items: [item('F1')] }));
  const { handle, stop } = createConsole({
    roots: [],
    tickMs: 20,
    channel: createChannel({ dir }),
    scan: async () => ({ sessions: [], problems: [], spend: { today: 0, agents: [] } }),
    readData: async (name) => fs.promises.readFile(path.join(dir, name), 'utf8').catch(() => null),
  });
  const server = http.createServer(handle);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  let last;
  t.after(() => {
    stop();
    server.closeAllConnections();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  http.get(`http://127.0.0.1:${server.address().port}/events`, (res) => {
    let text = '';
    res.on('data', (chunk) => {
      text += chunk;
      for (let end; (end = text.indexOf('\n\n')) >= 0; text = text.slice(end + 2))
        if (!text.startsWith('retry')) last = JSON.parse(text.slice(0, end).match(/^data: (.+)$/m)[1]);
    });
    res.on('error', () => {});
  });
  const until = async (check) => {
    for (let i = 0; i < 200 && !(last && check(last)); i += 1) await new Promise((r) => setTimeout(r, 10));
    assert.ok(last && check(last));
  };
  const listed = (s) => s.nodes.some((n) => n.kind === 'followup');
  await until((s) => listed(s) && !s.problems.includes('followups.json'));
  fs.writeFileSync(target, '{"items":[');
  await until((s) => s.problems.includes('followups.json') && listed(s));
  fs.rmSync(target);
  await until((s) => !s.problems.includes('followups.json') && !listed(s));
});
