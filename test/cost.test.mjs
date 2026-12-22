import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { budget, costOf, dayOf, perTicket } from '../cost.mjs';
import { digestLine, newDigest } from '../digest.mjs';
import { createScanner } from '../scan.mjs';

// Synthetic data only. Noon, so the day is the same in every time zone the tests run in.
const NOW = new Date(2030, 0, 2, 12).getTime();
const DAY = 24 * 60 * 60_000;
const M = 1e6;
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test('prices every kind of token, and the most exact model name wins', () => {
  near(
    costOf('claude-opus-5-6', {
      input_tokens: M,
      output_tokens: M,
      cache_read_input_tokens: M,
      cache_creation_input_tokens: 2 * M,
      cache_creation: { ephemeral_1h_input_tokens: M },
    }),
    4 + 20 + 0.2 + 5 + 8,
  );
  near(costOf('claude-opus-5-6[1m]', { input_tokens: M }), 4);
  near(costOf('claude-opus-5-20300101', { input_tokens: M }), 5);
  near(costOf('claude-opus-5-6', { input_tokens: M, speed: 'fast' }), 8);
  near(costOf('claude-haiku-5-5', { input_tokens: 100_000 }), 0.01);
  near(costOf('claude-haiku-5-5', { input_tokens: 200_000 }), 0.1);
  near(costOf('claude-next', { input_tokens: M }), 5);
  assert.deepEqual(
    [costOf('<synthetic>', { input_tokens: M }), costOf(undefined), costOf('claude-opus-5-6')],
    [0, 0, 0],
  );
});

const row = (id, at, output, cwd = '/me/tools') =>
  `${JSON.stringify({
    type: 'assistant',
    cwd,
    timestamp: new Date(at).toISOString(),
    message: { id, model: 'claude-opus-5-6', usage: { output_tokens: output }, content: [] },
  })}\n`;

test('a message repeated over several rows is paid once, on its own day', () => {
  const d = newDigest();
  digestLine(d, row('m1', NOW - DAY, M));
  digestLine(d, row('m2', NOW, 1));
  digestLine(d, row('m2', NOW, 2 * M));
  near(d.cost[dayOf(NOW - DAY)], 20);
  near(d.cost[dayOf(NOW)], 40);
});

const LIMITS = { dayLimit: 50, ticketLimit: 25 };

test('a limit blocks once it is reached, and only ticket work counts for the day', () => {
  const at = (today, usd, all = today) => budget({ all, tickets: { 'AB-1': { usd, today } } }, LIMITS);
  assert.equal(at(49.99, 0, 500).day.blocked, undefined);
  assert.deepEqual(at(50, 0, 80.5).day, {
    today: 50,
    notCounted: 30.5,
    ...LIMITS,
    blocked: 'The daily limit for ticket work is reached: about $50.00 of $50.',
  });
  assert.equal(budget({ all: 90, tickets: {} }, LIMITS).day.blocked, undefined);
  assert.deepEqual(at(0, 24.991).ticket('AB-1'), { spent: 24.99, blocked: undefined });
  assert.match(at(0, 25).ticket('AB-1').blocked, /ticket limit is reached/);
  assert.equal(at(0, 25).ticket('AB-2').spent, 0);
});

test('each agent counts once: for the first shown ticket it names, else the one its parent names', () => {
  const agents = [
    { titles: ['UTF-8 fix for AB-1 and AB-2'], usd: 1, today: 1 },
    { titles: ['Look around', 'AB-2 build'], usd: 2, today: 0 },
    { titles: ['AB-9 other'], usd: 4, today: 4 },
    { titles: [undefined, 'AB-1 lead'], usd: 8, today: 3 },
  ];
  assert.deepEqual(
    perTicket(agents, (k) => ['AB-1', 'AB-2'].includes(k)),
    { 'AB-1': { usd: 9, today: 4 }, 'AB-2': { usd: 2, today: 0 } },
  );
});

test('an agent working on the tool itself is not ticket work, even when its task names a ticket', async (t) => {
  const claudeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-tool-'));
  t.after(() => fs.rmSync(claudeDir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(claudeDir, 'sessions'));
  const dir = path.join(claudeDir, 'projects/-me-tools/s/subagents');
  fs.mkdirSync(dir, { recursive: true });
  const put = (file, text) => {
    fs.writeFileSync(file, text);
    fs.utimesSync(file, NOW / 1000, NOW / 1000);
  };
  put(path.join(claudeDir, 'projects/-me-tools/s.jsonl'), row('s', NOW, M));
  // Every agent starts in the tool's folder, since the main session does.
  const agent = (id, ...calls) => {
    put(path.join(dir, `agent-${id}.meta.json`), JSON.stringify({ description: `${id} like AB-1` }));
    const content = calls.map(([name, input]) => ({ type: 'tool_use', id: name, name, input }));
    const call = { type: 'assistant', cwd: '/me/tools/panel', timestamp: new Date(NOW).toISOString() };
    put(
      path.join(dir, `agent-${id}.jsonl`),
      row(id, NOW, M, '/me/tools/panel') + `${JSON.stringify({ ...call, message: { id: 'c', content } })}\n`,
    );
  };
  const edit = (file_path) => ['Edit', { file_path }];
  const bash = (command) => ['Bash', { command }];
  agent('tool', edit('/me/tools/panel/a.js'), bash('npm test'), edit('/me/Work/shop/x.js'));
  agent(
    'ticket',
    edit('/me/Work/shop/a.js'),
    bash('cd /me/Work/shop && npm test'),
    bash('node /me/tools/panel/say.mjs'),
  );
  agent('other', edit('/me/tools/panel-two/a.js'), ['mcp__board__read', { text: '/me/tools/panel/' }]);
  agent('idle');
  const names = async (toolRepos) => {
    const { spend } = await createScanner({ claudeDir, roots: ['/me/tools'], toolRepos, now: () => NOW })();
    near(spend.today, 100); // nothing is hidden from the total
    return spend.agents.map((a) => a.titles[0].split(' ')[0]).sort();
  };
  assert.deepEqual(await names(['panel']), ['idle', 'other', 'ticket']);
  assert.deepEqual(await names([]), ['idle', 'other', 'ticket', 'tool']);
});

test('spend covers ended sessions and earlier days of a ticket, and only the folders shown', async (t) => {
  const claudeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-spend-'));
  t.after(() => fs.rmSync(claudeDir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(claudeDir, 'sessions'));
  const write = (name, text, at) => {
    const file = path.join(claudeDir, 'projects', name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    fs.utimesSync(file, at / 1000, at / 1000);
  };
  const agent = (id, meta, ...rest) => {
    write(`-me-tools/old/subagents/agent-${id}.meta.json`, JSON.stringify(meta), NOW);
    write(`-me-tools/old/subagents/agent-${id}.jsonl`, ...rest);
  };
  write('-me-tools/old.jsonl', row('a', NOW - DAY, M) + row('b', NOW, M), NOW); // 20 today
  write('-me-tools/older.jsonl', row('c', NOW - DAY, M), NOW - DAY);
  write('-me-tools-code/x.jsonl', row('d', NOW, M, '/me/tools-code'), NOW);
  write('-elsewhere/x.jsonl', row('e', NOW, M, '/elsewhere'), NOW);
  agent('one', { description: 'AB-1 build' }, row('f', NOW - DAY, M), NOW - DAY); // 20 yesterday
  agent('two', { description: 'Check', parentAgentId: 'one' }, row('g', NOW, 2 * M), NOW); // 40 today
  agent('loop', { description: 'x', parentAgentId: 'loop' }, row('h', NOW - DAY, M), NOW - DAY);

  let time = NOW;
  const scan = createScanner({ claudeDir, roots: ['/me/tools'], now: () => time });
  const { spend, sessions } = await scan();
  assert.equal(sessions.length, 0);
  near(spend.today, 60);
  const { usd, today } = perTicket(spend.agents, (k) => k === 'AB-1')['AB-1'];
  near(usd, 60);
  near(today, 40);
  // Read again only now and then, and only what was added.
  fs.appendFileSync(path.join(claudeDir, 'projects/-me-tools/old.jsonl'), row('i', NOW, M));
  fs.utimesSync(path.join(claudeDir, 'projects/-me-tools/old.jsonl'), NOW / 1000, NOW / 1000);
  time += 1000;
  near((await scan()).spend.today, 60);
  time += 15_000;
  near((await scan()).spend.today, 80);
});
