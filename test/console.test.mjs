import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { digestLine, newDigest } from '../digest.mjs';
import { build, projectLabel } from '../tree.mjs';
import { createChannel } from '../channel.mjs';
import { closedIds, parsePending } from '../pending.mjs';
import { createScanner } from '../scan.mjs';
import { allowed, createConsole } from '../server.mjs';
import { FILES, FOLDER, installed, voiceFile } from '../voice-natural.mjs';

// Synthetic data only.
const NOW = 1_800_000_000_000;
const ROOTS = ['/me/My Files', '/me/tools'];
const opts = { now: NOW, roots: ROOTS, silentMs: 300_000 };
const digest = (extra = {}) => ({ ...newDigest(), ...extra });
const agent = (id, extra = {}) => ({
  id,
  parentId: null,
  type: 'dev',
  description: id,
  finished: false,
  startedAt: NOW - 1000,
  lastActivity: NOW,
  digest: digest(),
  ...extra,
});
const session = (agents = [], extra = {}) => ({
  sessionId: 'sess',
  name: 'Jarvis',
  status: 'busy',
  kind: 'bg',
  cwd: ROOTS[0],
  startedAt: NOW - 1e6,
  lastActivity: NOW,
  digest: digest(),
  agents,
  ...extra,
});
const statusOf = (s, id) => build([s], opts).find((n) => n.id.endsWith(`:${id}`))?.status;

const assistant = (content, extra = {}, usage) =>
  JSON.stringify({
    type: 'assistant',
    cwd: '/me/tools',
    timestamp: new Date(NOW).toISOString(),
    message: { id: 'm1', model: 'claude-x', usage, content },
    ...extra,
  });
const call = (name, input, id = 't1') => ({ type: 'tool_use', id, name, input });
const shellResult = (id, call_id) =>
  JSON.stringify({
    type: 'user',
    timestamp: new Date(NOW).toISOString(),
    toolUseResult: { backgroundTaskId: id, stdout: 'SECRET' },
    message: { content: [{ type: 'tool_result', tool_use_id: call_id, content: 'SECRET' }] },
  });
const notice = (id, status) =>
  JSON.stringify({
    type: 'queue-operation',
    operation: 'enqueue',
    timestamp: new Date(NOW).toISOString(),
    content: `<task-notification><task-id>${id}</task-id><status>${status}</status><result>SECRET</result></task-notification>`,
  });

test('digest keeps steps, model, folder and tokens, counting a repeated message once', () => {
  const d = newDigest();
  const usage = { input_tokens: 1, cache_creation_input_tokens: 10, cache_read_input_tokens: 999, output_tokens: 5 };
  digestLine(d, assistant([call('Bash', { description: 'Run tests' })], {}, usage));
  digestLine(d, assistant([call('Read', { file_path: '/x' })], {}, { ...usage, output_tokens: 9 }));
  assert.deepEqual([d.model, d.cwd, d.tokens], ['claude-x', '/me/tools', 20]);
  assert.deepEqual(
    d.steps.map((s) => [s.tool, s.text]),
    [
      ['Bash', 'Run tests'],
      ['Read', ''],
    ],
  );
});

test('digest never stores prompts, replies, commands, paths, inputs or outputs', () => {
  const d = newDigest();
  digestLine(
    d,
    assistant([
      { type: 'text', text: 'SECRET' },
      { type: 'thinking', thinking: 'SECRET' },
      call('Bash', { command: 'SECRET', description: 'ok' }),
      call('Agent', { prompt: 'SECRET', description: 'ok' }),
      call('mcp__x', { description: 'SECRET' }),
    ]),
  );
  digestLine(d, JSON.stringify({ type: 'user', message: { content: 'SECRET "backgroundTaskId"' } }));
  digestLine(d, shellResult('b1', 't1'));
  digestLine(d, notice('b1', 'failed'));
  assert.doesNotMatch(JSON.stringify(d), /SECRET/);
  assert.deepEqual(
    d.shells.map((s) => [s.id, s.title]),
    [['b1', 'ok']],
  );
  assert.equal(d.ended.b1.ok, false);
});

test('a command stopped by hand has ended, though Claude Code sends no notice for it', () => {
  const d = newDigest();
  digestLine(d, assistant([call('Bash', { description: 'Serve' })]));
  digestLine(d, shellResult('b1', 't1'));
  digestLine(d, shellResult('b2', 't1'));
  const result = {
    task_id: 'b1',
    task_type: 'local_bash',
    message: 'Successfully stopped task: b1',
    command: 'SECRET',
  };
  digestLine(d, JSON.stringify({ type: 'user', timestamp: new Date(NOW).toISOString(), toolUseResult: result }));
  assert.deepEqual(d.ended, { b1: { at: NOW, ok: true } });
  assert.doesNotMatch(JSON.stringify(d), /SECRET/);
});

test('digest counts lines it cannot read', () => {
  const d = newDigest();
  digestLine(d, '{"type":"assistant", broken');
  assert.equal(d.badLines, 1);
});

test('project label comes from the ticket and the folder the work happens in', () => {
  assert.equal(projectLabel('/me/My Files/Repositories/auth/src', 'Fix login', ROOTS), 'auth');
  assert.equal(projectLabel('/me/My Files/Repositories/auth', 'Test AB-12', ROOTS), 'AB-12 · auth');
  assert.equal(projectLabel('/me/tools', 'x', ROOTS), 'tools');
  assert.equal(projectLabel('/me/My Files', 'x', ROOTS), null);
  assert.equal(projectLabel('/me/Code/app', 'x', ROOTS), null);
  const nodes = build(
    [session([agent('a', { digest: digest({ cwd: '/me/My Files/Repositories/other' }) })], { cwd: '/me/tools' })],
    opts,
  );
  assert.deepEqual(
    nodes.map((n) => n.project),
    ['tools', 'other'],
  );
});

test('statuses: working, silent, finished, failed, waiting', () => {
  assert.equal(statusOf(session([agent('x')]), 'x'), 'working');
  assert.equal(statusOf(session([agent('x', { lastActivity: NOW - 300_001 })]), 'x'), 'silent');
  assert.equal(statusOf(session([agent('x', { finished: true })]), 'x'), 'done');
  const ended = (ok) => ({ digest: digest({ ended: { x: { at: NOW, ok } } }) });
  assert.equal(statusOf(session([agent('x', { finished: true })], ended(false)), 'x'), 'failed');
  assert.equal(
    statusOf(
      session([agent('x', { lastActivity: NOW })], {
        digest: digest({ ended: { x: { at: NOW - 60_000, ok: true } } }),
      }),
      'x',
    ),
    'working',
  ); // resumed
  assert.equal(statusOf(session([agent('x', { lastActivity: NOW - 2e6 })]), 'x'), undefined); // from an earlier run
  assert.equal(build([session([], { status: 'idle' })], opts)[0].status, 'idle');
});

test('finished work stays, however old, with its parents', () => {
  const nodes = build(
    [session([agent('x', { finished: true, lastActivity: 5 }), agent('y', { parentId: 'x' })])],
    opts,
  );
  assert.deepEqual(
    nodes.map((n) => [n.parent, n.status]),
    [
      [null, 'working'],
      ['s:sess', 'done'],
      ['a:sess:x', 'working'],
    ],
  );
  assert.equal(nodes[1].endedAt, 5);
});

test('background shells hang off whoever started them', () => {
  const shells = [{ id: 'b1', title: 'Serve', startedAt: NOW - 10 }];
  const nodes = build(
    [
      session([agent('x', { digest: digest({ shells }) })], {
        digest: digest({ shells: [{ id: 'b0', title: 'Old', startedAt: 5 }] }),
      }),
    ],
    opts,
  );
  assert.deepEqual(
    nodes.filter((n) => n.kind === 'shell').map((n) => [n.title, n.parent, n.status]),
    [['Serve', 'a:sess:x', 'working']],
  );
});

test('pending keeps open items only, with carried items first', () => {
  const md =
    '# T\n- [ ] stray\n## Items\n### 1 First job\n- [ ] S1.1 Do it\n- [x] S1.2 Done\n- [ ] No id\n### 2 Finished\n- [x] S2.1 Done\n## Carried (later)\n- [ ] A87 Decide `x` **now**\n';
  assert.deepEqual(parsePending(md), [
    { title: 'Needs a decision', items: [{ id: 'A87', text: 'Decide x now' }] },
    {
      title: 'First job',
      items: [
        { id: 'S1.1', text: 'Do it' },
        { id: '', text: 'No id' },
      ],
    },
  ]);
  assert.deepEqual(closedIds(md), ['S1.2', 'S2.1']);
});

function fixture(cwd = '/me/tools/sub') {
  const claudeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-'));
  const sub = path.join(claudeDir, 'projects', 'p', 'sess', 'subagents');
  fs.mkdirSync(sub, { recursive: true });
  fs.mkdirSync(path.join(claudeDir, 'sessions'));
  const reg = path.join(claudeDir, 'sessions', '1.json');
  const log = path.join(claudeDir, 'projects', 'p', 'sess.jsonl');
  fs.writeFileSync(
    reg,
    JSON.stringify({ pid: 1, sessionId: 'sess', name: 'Jarvis', status: 'busy', kind: 'bg', startedAt: 5, cwd }),
  );
  fs.writeFileSync(path.join(claudeDir, 'sessions', '2.json'), JSON.stringify({ pid: 2, sessionId: 'dead', cwd }));
  fs.writeFileSync(log, `${assistant([call('Bash', { command: 'SECRET', description: 'First' })])}\n`);
  fs.writeFileSync(path.join(sub, 'agent-a1.meta.json'), JSON.stringify({ agentType: 'dev', description: 'Fix it' }));
  fs.writeFileSync(path.join(sub, 'agent-a1.jsonl'), `${assistant([call('Edit', { new_string: 'SECRET' })])}\n`);
  return { claudeDir, reg, log, scan: createScanner({ claudeDir, roots: ROOTS, isAlive: (pid) => pid === 1 }) };
}

test('scan follows a growing transcript, including a line written in two halves', async () => {
  const { scan, log } = fixture();
  const steps = async () => (await scan()).sessions[0].digest.steps.map((s) => s.text);
  assert.deepEqual(await steps(), ['First']);
  const next = `${assistant([call('Bash', { description: 'Sécond' })])}\n`;
  const cut = Buffer.from(next);
  const at = cut.indexOf(0xc3) + 1; // in the middle of a two-byte character
  fs.appendFileSync(log, cut.subarray(0, at));
  assert.deepEqual(await steps(), ['First']);
  fs.appendFileSync(log, cut.subarray(at));
  assert.deepEqual(await steps(), ['First', 'Sécond']);
});

test('scan shows only live sessions started inside the work folders', async () => {
  const count = async (cwd) => (await fixture(cwd).scan()).sessions.length;
  assert.equal(await count('/me/tools'), 1);
  assert.equal(await count('/me/My Files/x'), 1);
  assert.equal(await count('/me/tools-code'), 0);
  assert.equal(await count('/me/Code'), 0);
  assert.equal(await count(undefined), 1); // default folder
});

test('scan reports what it cannot read, and survives a half-written registry file', async () => {
  const { scan, reg, claudeDir } = fixture();
  assert.deepEqual((await scan()).problems, []);
  fs.writeFileSync(reg, '{"pid": 1, "sess');
  fs.utimesSync(reg, 1, 1);
  assert.equal((await scan()).sessions[0].name, 'Jarvis');
  fs.writeFileSync(path.join(claudeDir, 'sessions', '3.json'), 'nope');
  assert.deepEqual((await scan()).problems, ['3.json']);
  fs.rmSync(path.join(claudeDir, 'sessions'), { recursive: true });
  assert.equal((await scan()).problems.length, 1);
});

test('only this machine and this page may read it', () => {
  const ok = (h) => allowed({ host: 'jarvis.localhost:3011', ...h }, 3011);
  assert.ok(ok({}) && ok({ host: '[::1]:3011' }) && ok({ origin: 'http://jarvis.localhost:3011' }));
  assert.ok(ok({ 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' })); // a clicked link
  assert.ok(!ok({ host: 'evil.example:3011' }) && !ok({ host: 'localhost:80' }) && !ok({ host: undefined }));
  assert.ok(!ok({ origin: 'http://evil.example' }) && !ok({ origin: 'null' }));
  assert.ok(!ok({ 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'cors' }));
});

const talk = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-talk-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return createChannel({ dir });
};

async function serve(t, options) {
  const distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-dist-'));
  fs.mkdirSync(path.join(distDir, 'assets'));
  const icons = ['icon.svg', 'favicon.ico', 'apple-touch-icon.png'];
  const detector = ['assets/ort-a.b-1.wasm', 'assets/silero-1.onnx', 'assets/ort-a.b-1.mjs'];
  for (const f of ['index.html', 'mic-worklet.js', 'private.txt', 'assets/index-a_1.js', ...detector, ...icons])
    fs.writeFileSync(path.join(distDir, f), f);
  const { handle, stop } = createConsole({ roots: ROOTS, tickMs: 20, distDir, ...options });
  const server = http.createServer(handle);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => {
    stop();
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address();
  const ask = (url, headers = {}, method = 'GET', body) =>
    new Promise((resolve, reject) =>
      http.request({ host: '127.0.0.1', port, path: url, headers, method }, resolve).on('error', reject).end(body),
    );
  /** Yields each server-sent event as [name, data]. */
  async function* events() {
    let text = '';
    for await (const chunk of await ask('/events')) {
      text += chunk;
      for (let end; (end = text.indexOf('\n\n')) >= 0; text = text.slice(end + 2)) {
        const block = text.slice(0, end);
        yield [block.match(/^event: (.+)$/m)?.[1] ?? 'message', block.match(/^data: (.+)$/m)[1]];
      }
    }
  }
  return { ask, events, port };
}

test('server streams names but no content, and serves only the built page', async (t) => {
  const { ask, events } = await serve(t, {
    scan: fixture().scan,
    channel: talk(t),
    readTracker: async () => '## Items\n- [ ] S1.1 Do it',
    readData: async (name) =>
      name === 'work.json' ? '{"products":[{"name":"Zoo","verticals":[{"name":"Gates","items":["S1.1"]}]}]}' : null,
  });
  const code = async (...a) => {
    const r = await ask(...a);
    r.resume();
    return r.statusCode;
  };
  for (const url of ['/', '/assets/index-a_1.js', '/mic-worklet.js']) assert.equal(await code(url), 200, url);
  for (const url of [
    '/private.txt',
    '/../server.mjs',
    '/assets/../private.txt',
    '/assets/..',
    '/assets/%2e%2e/private.txt',
  ])
    assert.equal(await code(url), 404, url);
  for (const [url, type] of [
    ['/icon.svg', /^image\/svg\+xml/],
    ['/favicon.ico', /^image\/x-icon$/],
    ['/apple-touch-icon.png', /^image\/png$/],
    ['/assets/ort-a.b-1.wasm', /^application\/wasm$/], // a charset would stop it from compiling as it streams
    ['/assets/silero-1.onnx', /^application\/octet-stream$/],
    ['/assets/ort-a.b-1.mjs', /^text\/javascript/],
  ]) {
    const icon = await ask(url);
    icon.resume();
    assert.equal(icon.statusCode, 200, url);
    assert.match(icon.headers['content-type'], type);
  }
  assert.equal(await code('/events', { host: 'evil.example' }), 403);
  assert.equal(await code('/', {}, 'POST'), 405);
  assert.equal(await code('/inbox', {}, 'POST'), 403);
  const page = await ask('/');
  page.resume();
  assert.match(
    page.headers['content-security-policy'],
    /default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self';/,
  );
  assert.match(page.headers['content-security-policy'], /img-src 'self'/); // or the browser drops the tab icon
  assert.match(page.headers['content-security-policy'], /connect-src 'self';/); // no other origin, for anything
  // The one loosening is for WebAssembly: no eval, nothing inline, nothing made up in the page.
  assert.doesNotMatch(
    page.headers['content-security-policy'].replace("'wasm-unsafe-eval'", ''),
    /unsafe|blob:|data:|https?:|\*/,
  );
  // Isolated from other sites, which is what lets the natural voice use more than one processor core.
  assert.equal(page.headers['cross-origin-opener-policy'], 'same-origin');
  assert.equal(page.headers['cross-origin-embedder-policy'], 'require-corp');

  for await (const [name, data] of events()) {
    if (name !== 'message') continue;
    assert.deepEqual(
      JSON.parse(data).nodes.map((n) => n.label),
      ['Jarvis', 'Quick unblocks', 'Zoo', 'Gates', 'Do it', 'Fix it'],
    );
    assert.doesNotMatch(data, /SECRET|\/me\//);
    break;
  }
});

test('serves the natural voice, once installed: its own files, to this page only', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-voice-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { ask } = await serve(t, {
    scan: fixture().scan,
    channel: talk(t),
    natural: { ready: () => installed(dir), open: (name) => voiceFile(dir, name) },
  });
  const get = async (...a) => {
    const res = await ask(...a);
    let length = 0;
    let text = '';
    for await (const chunk of res) {
      length += chunk.length;
      if (length < 1000) text += chunk;
    }
    return { status: res.statusCode, headers: res.headers, length, text };
  };
  assert.equal((await get('/voice')).text, '{"natural":false}');
  assert.equal((await get('/voice/kokoro/config.json')).status, 404);

  for (const { name, bytes } of FILES) {
    const file = path.join(dir, FOLDER, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '');
    fs.truncateSync(file, bytes); // the size is right and it takes no room
  }
  fs.writeFileSync(path.join(dir, 'answers.jsonl'), 'private');
  fs.writeFileSync(path.join(dir, FOLDER, 'extra.json'), 'private');
  assert.equal((await get('/voice')).text, '{"natural":true}');
  for (const name of ['config.json', 'voices/bf_emma.bin']) {
    const got = await get(`/voice/kokoro/${name}?x`);
    const { bytes } = FILES.find((f) => f.name === name);
    assert.deepEqual([got.status, got.length, got.headers['content-length']], [200, bytes, String(bytes)], name);
    assert.match(got.headers['content-type'], /^application\/(json|octet-stream)$/);
    assert.equal(got.headers['x-content-type-options'], 'nosniff');
  }
  for (const name of [
    '',
    'extra.json',
    'voices',
    'voices/af_heart.bin',
    '../../answers.jsonl',
    '..%2f..%2fanswers.jsonl',
    '%2e%2e/%2e%2e/answers.jsonl',
    'voices/../../../answers.jsonl',
    'constructor',
  ])
    assert.equal((await get(`/voice/kokoro/${name}`)).status, 404, name);
  for (const url of ['/voice', '/voice/kokoro/config.json']) {
    assert.equal((await get(url, { host: 'evil.example' })).status, 403);
    assert.equal((await get(url, { origin: 'http://evil.example' })).status, 403);
    assert.equal((await get(url, { 'sec-fetch-site': 'cross-site' })).status, 403);
    assert.equal((await get(url, {}, 'POST')).status, 405);
  }
});

test('closes a voice file however its request ends, also when the page has already gone', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-voice-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  t.mock.method(console, 'error', () => {});
  const file = path.join(dir, 'big');
  fs.writeFileSync(file, '');
  fs.truncateSync(file, 20_000_000);
  const opened = [];
  let bytes = 20_000_000;
  let onceOpen = async () => {};
  const { ask, port } = await serve(t, {
    scan: fixture().scan,
    channel: talk(t),
    natural: {
      open: async () => {
        const handle = await fs.promises.open(file);
        opened.push(handle);
        await onceOpen();
        return { handle, bytes };
      },
    },
  });
  const url = '/voice/kokoro/config.json';
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const leave = (when) =>
    new Promise((resolve) => {
      const req = http.get({ host: '127.0.0.1', port, path: url }, (res) => {
        if (when === 'half way') res.once('data', () => req.destroy());
      });
      req.on('error', () => {}).on('close', resolve);
      if (when === 'at once') onceOpen = () => wait(50, req.destroy()); // long enough for the server to notice
    });

  let length = 0;
  for await (const chunk of await ask(url)) length += chunk.length;
  assert.equal(length, bytes);
  await leave('half way');
  await leave('at once');
  await leave('at once');
  await wait(100);
  onceOpen = async () => {};
  bytes = 'not\na number'; // the headers cannot be written
  const failed = await ask(url);
  failed.resume();
  assert.equal(failed.statusCode, 500);

  for (let i = 0; i < 100 && opened.some((handle) => handle.fd !== -1); i++) await wait(10);
  const left = opened.map((handle) => handle.fd !== -1);
  await Promise.all(opened.map((handle) => handle.close().catch(() => {})));
  assert.deepEqual(left, [false, false, false, false, false]);
});

test('without a natural voice to serve, as in the demo, there is no such route', async (t) => {
  const { ask } = await serve(t, { scan: fixture().scan, channel: talk(t) });
  for (const url of ['/voice', '/voice/kokoro/config.json']) {
    const res = await ask(url);
    res.resume();
    assert.equal(res.statusCode, 404);
  }
});

test('a message from the page is saved and shows up at once; agents must be on the page', async (t) => {
  const { ask, events, port } = await serve(t, { scan: fixture().scan, channel: talk(t) });
  let token;
  let post;
  for await (const [name, data] of events()) {
    if (name === 'token') {
      token = data;
      post = async (body) => {
        const host = `localhost:${port}`;
        const res = await ask(
          '/inbox',
          { host, origin: `http://${host}`, 'content-type': 'application/json', 'x-jarvis-token': token },
          'POST',
          JSON.stringify(body),
        );
        res.resume();
        return res.statusCode;
      };
      continue;
    }
    const { sent, nodes } = JSON.parse(data);
    if (!sent.length) {
      assert.equal(nodes.find((n) => n.label === 'Fix it').agentId, 'a1');
      assert.equal(await post({ type: 'message', text: 'hi', agentId: 'nobody' }), 400);
      assert.equal(await post({ type: 'message', text: 'hi', agentId: 'a1' }), 201);
      continue;
    }
    assert.deepEqual([sent.length, sent[0].text, sent[0].agentId], [1, 'hi', 'a1']);
    break;
  }
});

test('work is not started over a limit, and only what Jarvis asks now can be approved', async (t) => {
  const old = fixture();
  const spend = { today: 90, agents: [{ titles: ['AB-1 build'], usd: 25, today: 1 }] };
  const ticket = (key) => ({ key, title: key, status: 'In Progress', items: [], repos: [] });
  const items = { 'AB-2': { action: 'Comment on AB-2', draft: 'Done.' }, 'AB-3': { action: 'Merge it' } };
  const channel = talk(t);
  fs.writeFileSync(path.join(channel.dir, 'items.json'), JSON.stringify(items));
  const { ask, events, port } = await serve(t, {
    scan: async () => ({ ...(await old.scan()), spend }),
    channel,
    readData: async (name) =>
      name === 'work.json'
        ? JSON.stringify({
            products: [{ name: 'Zoo', verticals: [{ name: 'Gates', tickets: ['AB-1', 'AB-2', 'AB-3'].map(ticket) }] }],
          })
        : null,
  });
  let token;
  const post = async (body) => {
    const host = `localhost:${port}`;
    const res = await ask(
      '/inbox',
      { host, origin: `http://${host}`, 'content-type': 'application/json', 'x-jarvis-token': token },
      'POST',
      JSON.stringify(body),
    );
    let text = '';
    for await (const chunk of res) text += chunk;
    return [res.statusCode, JSON.parse(text).error];
  };
  const code = async (body) => (await post(body))[0];
  for await (const [name, data] of events()) {
    if (name === 'token') {
      token = data;
      continue;
    }
    const s = JSON.parse(data);
    assert.deepEqual(s.spend, { today: 1, notCounted: 89, dayLimit: 50, ticketLimit: 25 });
    assert.deepEqual(await post({ type: 'start', ticketKey: 'AB-1' }), [
      409,
      'The ticket limit is reached: about $25.00 of $25.',
    ]);
    assert.equal(await code({ type: 'start', ticketKey: 'AB-2' }), 201);
    const approve = { type: 'approve', ticketKey: 'AB-2', action: 'Comment on AB-2', text: 'Done!' };
    assert.equal(await code(approve), 201);
    assert.equal(await code({ ...approve, action: 'Merge it' }), 409);
    assert.equal(await code({ ...approve, text: undefined }), 409);
    assert.equal(await code({ type: 'approve', ticketKey: 'AB-3', action: 'Merge it' }), 201);
    assert.equal(await code({ type: 'message', text: 'still fine' }), 201);
    break;
  }
  spend.agents[0].today = 50;
  for await (const [name, data] of events()) {
    if (name !== 'message' || !JSON.parse(data).spend.blocked) continue;
    assert.match((await post({ type: 'start', ticketKey: 'AB-2' }))[1], /daily limit for ticket work/);
    break;
  }
});

test('the same approval, start, review or close is taken once', async (t) => {
  const old = fixture();
  const channel = talk(t);
  const items = (draft) =>
    fs.writeFileSync(path.join(channel.dir, 'items.json'), JSON.stringify({ A: { action: 'Post it', draft } }));
  items('One');
  let file = { title: 'Old one', itemIds: ['B'], decided: {}, state: 'open' };
  const board = { at: NOW, items: [{ id: 'C', title: 'C', ticket: 'AB-1' }] };
  const work = {
    products: [{ name: 'Zoo', verticals: [{ name: 'Gates', tickets: [{ key: 'AB-1', status: 'In Progress' }] }] }],
  };
  const files = () => ({ 'sessions.json': { 1: file }, 'board.json': board, 'work.json': work });
  const spend = { today: 25, agents: [{ titles: ['AB-1 build'], usd: 25, today: 1 }] };
  const open = () =>
    serve(t, {
      scan: async () => ({ ...(await old.scan()), spend }),
      channel: createChannel({ dir: channel.dir }),
      readData: async (name) => (files()[name] ? JSON.stringify(files()[name]) : null),
    });
  /** Waits for a snapshot like this, then hands over a way to post. */
  async function when({ ask, events, port }, ready) {
    let token;
    for await (const [name, data] of events()) {
      if (name === 'token') token = data;
      else if (ready(JSON.parse(data))) break;
    }
    const host = `localhost:${port}`;
    const head = { host, origin: `http://${host}`, 'content-type': 'application/json', 'x-jarvis-token': token };
    return async (body) => {
      const res = await ask('/inbox', head, 'POST', JSON.stringify(body));
      let text = '';
      for await (const chunk of res) text += chunk;
      return JSON.parse(text).error ?? res.statusCode;
    };
  }
  const drafted = (draft) => (s) => s.prepared[0]?.draft === draft;
  const twice = async (post, body) => (await Promise.all([post(body), post(body)])).sort();

  const server = await open();
  let post = await when(server, drafted('One'));
  const approve = { type: 'approve', itemId: 'A', action: 'Post it', text: 'One' };
  const given = 'you have already approved this';
  assert.deepEqual(await twice(post, approve), [201, given]);
  assert.equal(await post({ ...approve, text: ' One\n' }), given);
  assert.deepEqual(await twice(post, { type: 'start', itemId: 'A' }), [
    201,
    'you asked to start this less than a minute ago',
  ]);
  assert.match(await post({ type: 'start', itemId: 'C' }), /ticket limit is reached/);

  for (let i = 0; i < 60; i += 1) await channel.append({ type: 'message', text: `note ${i}` });
  const restarted = await open();
  post = await when(restarted, (s) => s.prepared[0]?.approved?.[0].text === 'One');
  assert.equal(await post(approve), given);

  items('Two');
  post = await when(restarted, drafted('Two'));
  assert.equal(
    await post({ ...approve, text: 'Two', draftId: 'of-the-old-one' }),
    'Jarvis has changed this text; check it again',
  );
  assert.equal(await post({ ...approve, text: 'Two' }), 201);

  assert.equal(await post({ type: 'drop', itemId: 'B' }), 201);
  post = await when(restarted, (s) => s.closing[0].review);
  assert.equal((await twice(post, { type: 'review', sessionId: '1' }))[0], 201);
  file = { ...file, state: 'ready', check: { at: Date.now() + 1, ok: true } };
  post = await when(restarted, (s) => s.closing[0].state === 'ready');
  assert.equal((await twice(post, { type: 'close', sessionId: '1' }))[0], 201);
  const lines = fs.readFileSync(path.join(channel.dir, 'inbox.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  const count = (type) => lines.filter((l) => l.type === type).length;
  assert.deepEqual(['approve', 'start', 'review', 'close'].map(count), [2, 1, 1, 1]);
});

test('an old session closes only after its check, and past a failed one only when told to', async (t) => {
  const channel = talk(t);
  const sessions = (extra) => JSON.stringify({ 1: { title: 'Old one', itemIds: ['A'], decided: {}, ...extra } });
  let file = sessions({ state: 'open' });
  const { ask, events, port } = await serve(t, {
    scan: fixture().scan,
    channel,
    readData: async (name) => (name === 'sessions.json' ? file : null),
  });
  let token;
  const code = async (body) => {
    const host = `localhost:${port}`;
    const res = await ask(
      '/inbox',
      { host, origin: `http://${host}`, 'content-type': 'application/json', 'x-jarvis-token': token },
      'POST',
      JSON.stringify(body),
    );
    res.resume();
    return res.statusCode;
  };
  const close = { type: 'close', sessionId: '1' };
  let step = 0;
  for await (const [name, data] of events()) {
    if (name === 'token') {
      token = data;
      continue;
    }
    const session = JSON.parse(data).closing?.[0];
    if (step === 0 && session.state === 'open') {
      step = 1;
      assert.equal(await code({ type: 'review', sessionId: '1' }), 409);
      assert.equal(await code({ type: 'drop', itemId: 'A' }), 201);
    } else if (step === 1 && session.review) {
      step = 2;
      assert.equal(await code(close), 409);
      assert.equal(await code({ type: 'review', sessionId: '1' }), 201);
      file = sessions({ state: 'ready', check: { at: Date.now() + 1, ok: false, notes: ['Not pushed'] } });
    } else if (step === 2 && session.state === 'ready') {
      step = 3;
      assert.equal(await code(close), 409);
      await new Promise((r) => setTimeout(r, 5));
      assert.equal(await code({ ...close, anyway: true }), 201);
    } else if (step === 3 && session.closed) {
      assert.ok(!JSON.parse(data).nodes.some((n) => n.kind === 'session' && n.id === 'close:1'));
      assert.equal(await code({ ...close, anyway: true }), 409);
      break;
    }
  }
});
