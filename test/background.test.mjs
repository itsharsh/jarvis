import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { splitBackground } from '../background.mjs';
import { createChannel } from '../channel.mjs';
import { settings } from '../config.mjs';
import { digestLine, newDigest } from '../digest.mjs';
import { createScanner } from '../scan.mjs';
import { createConsole } from '../server.mjs';
import { build } from '../tree.mjs';
import { arrange } from '../work.mjs';

// Synthetic data only.
const NOW = 1_800_000_000_000;
const MIN = 60_000;
const ROOTS = ['/me/tools'];
const PLACE = { path: '/me/tools/checker', name: 'Gate checker', about: 'Checks every gate' };
const session = (sessionId, extra = {}) => ({
  sessionId,
  name: sessionId,
  status: 'idle',
  cwd: '/me/tools/app',
  startedAt: NOW - 100 * MIN,
  lastActivity: NOW - MIN,
  digest: newDigest(),
  agents: [],
  ...extra,
});
const checker = (extra) => session('tick', { name: 'Tick 12 gate status', cwd: '/me/tools/checker/run', ...extra });
const agent = (id) => ({ id, description: id, startedAt: NOW - MIN, lastActivity: NOW, digest: newDigest() });
const shells = (ended, ...list) => ({
  ...newDigest(),
  ended,
  shells: list.map((s) => ({ startedAt: NOW - 90 * MIN, ...s })),
});
const split = (sessions, extra = {}) =>
  splitBackground(build(sessions, { now: NOW, roots: ROOTS, silentMs: 5 * MIN }), {
    sessions,
    places: [PLACE],
    now: NOW,
    hubName: 'Jarvis',
    ...extra,
  });

test('a session in a background folder leaves the map and is listed by its set name', () => {
  const { nodes, background } = split([session('work'), checker()]);
  assert.deepEqual(
    nodes.map((n) => n.id),
    ['s:work'],
  );
  assert.deepEqual(background, [
    {
      id: 's:tick',
      kind: 'session',
      label: 'Gate checker',
      about: 'Checks every gate',
      status: 'idle',
      startedAt: new Date(NOW - 100 * MIN).toISOString(),
      lastActivity: new Date(NOW - MIN).toISOString(),
    },
  ]);
});

test('the hub session and agents stay on the map, whatever folder they run in', () => {
  const { nodes } = split([
    session('hub', { name: 'Jarvis', cwd: PLACE.path }),
    checker({ agents: [agent('Fix the gate')] }),
  ]);
  assert.deepEqual(
    nodes.map((n) => [n.id, n.parent]),
    [
      ['s:hub', null],
      ['a:tick:Fix the gate', null],
    ],
  );
  const onMap = arrange({ nodes }).find((n) => n.id === 'a:tick:Fix the gate');
  assert.equal(onMap?.parent, 'hub');
});

test('running and freshly failed commands are listed with who started them, never on the map', () => {
  const own = shells(
    { ok: { at: NOW, ok: true }, bad: { at: NOW - MIN, ok: false }, old: { at: NOW - 61 * MIN, ok: false } },
    ...['run', 'ok', 'bad', 'old'].map((id) => ({ id, title: id })),
  );
  const helper = { ...agent('Helper'), digest: shells({}, { id: 'srv', title: 'Serve' }) };
  const { nodes, background } = split([session('work', { digest: own, agents: [helper] })], { places: [] });
  assert.ok(nodes.every((n) => n.kind !== 'shell'));
  assert.deepEqual(
    background.map((b) => [b.label, b.status, b.startedBy]),
    [
      ['bad', 'failed', 'work'],
      ['run', 'running', 'work'],
      ['Serve', 'running', 'Helper, in work'],
    ],
  );
});

test('a background folder with nothing running is restarting for 5 minutes, then stopped', () => {
  const status = (lastIn) => split([], { lastIn }).background.map((b) => b.status);
  assert.deepEqual(status({ [PLACE.path]: NOW - 4 * MIN }), ['restarting']);
  assert.deepEqual(status({ [PLACE.path]: NOW - 6 * MIN }), ['stopped']);
  assert.deepEqual(status({}), ['stopped']);
});

test('a watcher is listed until its time is up or it ends', () => {
  const at = new Date(NOW - 10 * MIN).toISOString();
  const lines = [
    {
      type: 'assistant',
      message: {
        content: [
          { type: 'tool_use', id: 't1', name: 'Monitor', input: { description: 'Watch the build', command: 'SECRET' } },
        ],
      },
    },
    {
      type: 'user',
      message: { content: [{ tool_use_id: 't1', content: 'SECRET' }] },
      toolUseResult: { taskId: 'm1', timeoutMs: 30 * MIN, persistent: false },
    },
    {
      type: 'queue-operation',
      operation: 'enqueue',
      timestamp: new Date(NOW - MIN).toISOString(),
      content: '<task-notification><task-id>m1</task-id><event>SECRET</event></task-notification>',
    },
  ];
  const digest = newDigest();
  for (const l of lines) digestLine(digest, JSON.stringify({ timestamp: at, ...l }));
  assert.doesNotMatch(JSON.stringify(digest), /SECRET/);
  const listed = (now) =>
    splitBackground(build([session('work', { digest })], { now, roots: ROOTS, silentMs: 5 * MIN }), {
      sessions: [],
      now,
    }).background.map((b) => [b.kind, b.label, b.lastActivity]);
  assert.deepEqual(listed(NOW), [['watcher', 'Watch the build', new Date(NOW - MIN).toISOString()]]);
  assert.deepEqual(listed(NOW + 21 * MIN), []);
  digest.ended.m1 = { at: NOW, ok: true };
  assert.deepEqual(listed(NOW), []);
});

test('the setting takes paths or named folders inside the roots', () => {
  const file = (background) => ({ roots: ['~/tools'], background });
  assert.deepEqual(settings({}, {}, '/me').background, []);
  assert.deepEqual(settings(file(['~/tools/checker', { ...PLACE }]), {}, '/me').background, [
    { path: '/me/tools/checker', name: 'checker', about: undefined },
    PLACE,
  ]);
  assert.deepEqual(settings(file(['~/tools/checker']), { JARVIS_ROOTS: '/other' }, '/me').background, []);
  for (const wrong of ['x', [1], [null], [{ name: 'x' }], [{ path: '~/tools/a', name: '' }]])
    assert.throws(() => settings(file(wrong), {}, '/me'), /background must be a list/);
  assert.throws(() => settings(file(['~/tools-2']), {}, '/me'), /inside roots/);
});

test(
  'from the files to the page: last activity outlives the session, and paths stay here',
  { timeout: 60_000 },
  async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-background-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const place = { path: path.join(dir, 'work/checker'), name: 'Gate checker' };
    const project = path.join(dir, 'claude/projects', path.join(dir, 'work/checker').replace(/[^a-zA-Z0-9]/g, '-'));
    fs.mkdirSync(project, { recursive: true });
    fs.mkdirSync(path.join(dir, 'claude/sessions'));
    const reg = path.join(dir, 'claude/sessions/1.json');
    fs.writeFileSync(
      reg,
      JSON.stringify({ sessionId: 'tick', name: 'Tick 1', status: 'idle', cwd: place.path, pid: 1, startedAt: NOW }),
    );
    const log = path.join(project, 'tick.jsonl');
    fs.writeFileSync(log, `${JSON.stringify({ type: 'user', cwd: place.path })}\n`);
    fs.utimesSync(log, NOW / 1000, NOW / 1000);

    let now = NOW;
    let alive = true;
    const roots = [path.join(dir, 'work')];
    const { handle, stop } = createConsole({
      roots,
      places: [place],
      channel: createChannel({ dir }),
      scan: createScanner({
        claudeDir: path.join(dir, 'claude'),
        roots,
        background: [place],
        isAlive: () => alive,
        now: () => now,
      }),
      tickMs: 10,
      now: () => now,
    });
    t.after(stop);
    const { default: http } = await import('node:http');
    const server = http.createServer(handle);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
    const until = async (status) => {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/events`);
      let text = '';
      for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
        text += chunk;
        const snapshots = [...text.matchAll(/^data: (\{"at".+)\n\n/gm)].map((m) => JSON.parse(m[1]));
        const found = snapshots.find((s) => s.background[0].status === status);
        if (found) return found;
      }
      return null;
    };
    const running = await until('idle');
    assert.equal(running.background[0].label, 'Gate checker');
    assert.ok(!running.nodes.some((n) => n.label.includes('Tick')));
    assert.ok(!JSON.stringify(running).includes(dir));
    alive = false;
    now += MIN;
    assert.equal((await until('restarting')).background[0].lastActivity, new Date(NOW).toISOString());
    now += 6 * MIN;
    assert.equal((await until('stopped')).background.length, 1);
  },
);
