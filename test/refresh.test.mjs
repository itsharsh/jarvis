import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { createChannel } from '../channel.mjs';
import { settings } from '../config.mjs';
import { createRefresh } from '../refresh.mjs';
import { createConsole } from '../server.mjs';

// A made-up command: it notes each run, then does what the test asks. Nothing real is refreshed.
const FAKE = `
const fs = require('node:fs');
const [dir, what] = process.argv.slice(1);
fs.appendFileSync(dir + '/runs', process.pid + '\\n');
if (what === 'fail') process.exit(1);
if (what === 'hang') setInterval(() => {}, 1000);
if (what === 'slow') setTimeout(() => {}, 400);
if (what === 'copy') fs.writeFileSync(dir + '/board.json', JSON.stringify({ at: Date.now(), items: [{ id: 'S1.1', title: 'New title' }] }));
`;

function fake(t, what, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-refresh-'));
  const command = [process.execPath, '-e', FAKE, dir, what];
  const refresh = createRefresh({ command, everyMinutes: 5, copiedAt: () => 0, ...options });
  t.after(() => {
    refresh.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const runs = () => {
    try {
      return fs.readFileSync(path.join(dir, 'runs'), 'utf8').trim().split('\n').map(Number);
    } catch {
      return [];
    }
  };
  return { refresh, runs, dir, command };
}
async function until(ok, what) {
  for (let i = 0; i < 1000; i++) {
    if (ok()) return;
    await wait(10);
  }
  assert.fail(`never happened: ${what}`);
}
const alive = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
const idle = (refresh) => () => !refresh.state().running;

test('refresh: runs on schedule, and a failure waits for the next slot', async (t) => {
  const { refresh, runs } = fake(t, 'fail', { everyMinutes: 0.01 }); // 600 ms
  const from = Date.now();
  await refresh.start();
  await until(() => runs().length >= 3, 'three runs');
  assert.ok(Date.now() - from >= 1100, 'two full slots passed between three runs');
  await until(idle(refresh), 'the end');
  assert.equal(refresh.state().error, 'the command ended with code 1');
});

test('refresh: a run longer than its slot does not end the schedule', async (t) => {
  const { refresh, runs } = fake(t, 'slow', { everyMinutes: 0.004 }); // 240 ms, and a run takes over 400
  await refresh.start();
  await until(() => runs().length >= 3, 'three runs');
});

test('refresh: a new copy waits its turn', async (t) => {
  const { refresh, runs } = fake(t, 'ok', { copiedAt: () => Date.now() });
  await refresh.start();
  await wait(300);
  assert.deepEqual(runs(), []);
});

test('refresh: many clicks start one run, and at most one a minute', async (t) => {
  let time = 1_000_000_000;
  const { refresh, runs } = fake(t, 'slow', { now: () => time });
  const first = await Promise.all([refresh.ask(), refresh.ask(), refresh.ask()]);
  assert.deepEqual(first, ['running', 'running', 'running']);
  await until(idle(refresh), 'the end');
  assert.equal(await refresh.ask(), 'wait');
  time += 59_000;
  assert.equal(await refresh.ask(), 'wait');
  assert.equal(runs().length, 1);
  time += 2000;
  assert.equal(await refresh.ask(), 'running');
  await until(() => runs().length === 2, 'the second run');
});

test('refresh: a copy under a minute old is not fetched again, unless the last run failed', async (t) => {
  let time = 1_000_000_000;
  let at = 0;
  const { refresh } = fake(t, 'fail', { now: () => time, copiedAt: () => at });
  at = time - 60_000;
  assert.equal(await refresh.ask(), 'fresh');
  at -= 1;
  assert.equal(await refresh.ask(), 'running');
  await until(idle(refresh), 'the end');
  time += 61_000;
  at = time;
  assert.equal(await refresh.ask(), 'running');
});

test('refresh: a run that takes too long is ended, and so is one under way at shutdown', async (t) => {
  const hung = fake(t, 'hang', { timeoutMs: 1500 });
  await hung.refresh.ask();
  await until(() => hung.runs().length === 1, 'the start');
  await until(idle(hung.refresh), 'the limit');
  assert.equal(hung.refresh.state().error, 'it took longer than 2 seconds');
  await until(() => !alive(hung.runs()[0]), 'the end of the process');

  const cut = fake(t, 'hang');
  await cut.refresh.ask();
  await until(() => cut.runs().length === 1, 'the start');
  cut.refresh.stop();
  await until(() => !alive(cut.runs()[0]), 'the end of the process');
});

test('refresh: a command that cannot start is a failure, not a crash', async (t) => {
  const { refresh } = fake(t, 'ok', { command: ['/no/such/program'] });
  await refresh.ask();
  await until(idle(refresh), 'the end');
  assert.match(refresh.state().error, /could not start \(ENOENT\)/);
});

test('refresh: the setting is checked, and only the file can give it', () => {
  assert.equal(settings({}, {}, '/me').refresh, null);
  assert.deepEqual(settings({ refresh: { command: ['node', '~/r.mjs'] } }, {}, '/me').refresh, {
    command: ['node', '/me/r.mjs'],
    everyMinutes: 5,
  });
  for (const refresh of ['node r.mjs', {}, { command: 'node' }, { command: [] }, { command: ['a', 1] }])
    assert.throws(() => settings({ refresh }), /refresh must be/);
  assert.throws(() => settings({ refresh: { command: ['a'], shell: true } }), /refresh must be/);
  for (const everyMinutes of [0, 0.5, '5'])
    assert.throws(() => settings({ refresh: { command: ['a'], everyMinutes } }), /1 or more/);
});

async function serve(t, what, board) {
  const { refresh: unused, dir, command, runs } = fake(t, what);
  unused.stop();
  if (board) fs.writeFileSync(path.join(dir, 'board.json'), JSON.stringify(board));
  const { handle, stop } = createConsole({
    roots: [],
    tickMs: 20,
    channel: createChannel({ dir }),
    refresh: what && { command, everyMinutes: 5 },
    scan: async () => ({ sessions: [], problems: [], spend: { today: 0, agents: [] } }),
    readData: async (name) => fs.promises.readFile(path.join(dir, name), 'utf8').catch(() => null),
  });
  const server = http.createServer(handle);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => {
    stop();
    server.closeAllConnections();
    server.close();
  });
  const host = `127.0.0.1:${server.address().port}`;
  const seen = [];
  let token = '';
  http.get(`http://${host}/events`, (res) => {
    let text = '';
    res.on('data', (chunk) => {
      text += chunk;
      for (let end; (end = text.indexOf('\n\n')) >= 0; text = text.slice(end + 2)) {
        const data = text.slice(0, end).match(/^data: (.+)$/m)[1];
        if (text.startsWith('retry')) token = data;
        else seen.push(JSON.parse(data));
      }
    });
    res.on('error', () => {});
  });
  await until(() => token && seen.length, 'the first snapshot');
  const post = (headers = {}, method = 'POST') =>
    new Promise((resolve, reject) =>
      http
        .request(
          `http://${host}/refresh`,
          {
            method,
            headers: {
              origin: `http://${host}`,
              'content-type': 'application/json',
              'x-jarvis-token': token,
              ...headers,
            },
          },
          async (res) => {
            let text = '';
            for await (const chunk of res) text += chunk;
            resolve([res.statusCode, text && JSON.parse(text)]);
          },
        )
        .on('error', reject)
        .end(method === 'POST' ? '{"command":["touch","/tmp/never"]}' : undefined),
    );
  return { post, seen, runs };
}
const board = (at) => ({ at, items: [{ id: 'S1.1', title: 'Old title' }] });
const labels = (shot) => shot.nodes.filter((n) => n.fromBoard).map((n) => n.label);

test('POST /refresh: checks the board for this page only, and the page gets the new copy', async (t) => {
  const { post, seen, runs } = await serve(t, 'copy', board(Date.now() - 2 * 60_000));
  assert.deepEqual(labels(seen[0]), ['Old title']);
  assert.equal(seen[0].boardStale, false);
  for (const [headers, status] of [
    [{ origin: 'http://evil.example' }, 403],
    [{ host: 'evil.example' }, 403],
    [{ 'sec-fetch-site': 'cross-site' }, 403],
    [{ 'x-jarvis-token': 'bad' }, 403],
    [{ 'content-type': 'text/plain' }, 415],
  ])
    assert.equal((await post(headers))[0], status, JSON.stringify(headers));
  assert.equal((await post({}, 'GET'))[0], 405);
  assert.deepEqual(runs(), [], 'a refused request starts nothing');

  assert.deepEqual(await post(), [202, { state: 'running' }]);
  await until(() => labels(seen.at(-1))[0] === 'New title' && !seen.at(-1).refresh.running, 'the new copy');
  assert.ok(
    seen.some((s) => s.refresh.running),
    'the page was told a check was under way',
  );
  assert.deepEqual(await post(), [202, { state: 'fresh' }]);
  assert.equal(runs().length, 1);
});

test('a failed refresh keeps the old copy, and says why', async (t) => {
  const at = Date.now() - 2 * 60_000;
  const { post, seen } = await serve(t, 'fail', board(at));
  await post();
  await until(() => seen.at(-1).refresh.error, 'the failure');
  const { boardAt, boardStale, refresh } = seen.at(-1);
  assert.deepEqual(labels(seen.at(-1)), ['Old title']);
  assert.deepEqual(
    [boardAt, boardStale, refresh.error],
    [new Date(at).toISOString(), true, 'the command ended with code 1'],
  );
});

test('without the setting there is no refresh to ask for', async (t) => {
  const { post, seen } = await serve(t, null, board(Date.now()));
  assert.equal(seen[0].refresh, undefined);
  assert.equal((await post())[0], 405);
});
