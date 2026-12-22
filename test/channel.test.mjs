import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cli, createChannel, createInbox, InputError, validate } from '../channel.mjs';

async function tmp(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'chan-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}
const channelIn = async (t) => {
  let n = 0;
  return createChannel({ dir: path.join(await tmp(t), 'data'), now: () => ++n, newId: () => `id${n}` });
};
const mode = async (file) => (await fs.stat(file)).mode & 0o777;

test('accepts only well-formed entries', () => {
  assert.deepEqual(validate({ type: 'decision', itemId: 'PE-1', optionId: 'A' }), {
    type: 'decision',
    itemId: 'PE-1',
    optionId: 'A',
  });
  for (const good of [
    { type: 'start', itemId: 'PE-1' },
    { type: 'start', ticketKey: 'PE-1' },
    { type: 'done', itemId: 'A1' },
    { type: 'message', text: 'x', agentId: 'a1' },
    { type: 'decision', itemId: 'A1', optionId: 'Extra large, please' }, // an option written as plain text
    { type: 'decision', ticketKey: 'PE-1', questionId: 'Which one, then?', text: 'x' },
    { type: 'approve', ticketKey: 'PE-1', action: 'Comment on PE-1', text: 'x' },
    { type: 'approve', itemId: 'A1', action: 'Merge it' },
  ])
    assert.deepEqual(validate(good), good);
  for (const bad of [
    null,
    [],
    { type: 'run' },
    { type: 'message' },
    { type: 'message', text: ' ' },
    { type: 'message', text: 'x'.repeat(4001) },
    { type: 'message', text: 'x', id: 'mine' },
    { type: 'message', text: 1 },
    { type: 'decision', itemId: 'a' },
    { type: 'decision', optionId: 'A' },
    { type: 'approve', itemId: 'A1', text: 'x' }, // names no action
    { type: 'approve', action: 'Merge it' },
    { type: 'approve', itemId: 'A1', action: 'Merge\nit' },
    { type: 'decision', itemId: 'A1', text: 'x', action: 'Merge it' }, // an answer never approves
    { type: 'done' },
    { type: 'done', text: 'x' },
    { type: 'message', text: 'x', agentId: '../x' },
    { type: 'start' },
    { type: 'start', itemId: '../x' },
    { type: 'decision', itemId: 'a', optionId: 'x'.repeat(301) },
    { type: 'decision', itemId: 'a', optionId: 'x\ny' },
    JSON.parse('{"type":"message","text":"x","__proto__":{}}'),
  ])
    assert.throws(() => validate(bad), InputError, JSON.stringify(bad));
});

test('stores privately and reads both sides in time order, skipping half-written lines', async (t) => {
  const channel = await channelIn(t);
  assert.deepEqual(await channel.read(), { messages: [], answers: [], items: {} });
  await channel.append({ type: 'message', text: 'hello' });
  await channel.reply({ text: ' hi \n', replyTo: 'id1', itemId: 'PE-1' });
  await fs.appendFile(path.join(channel.dir, 'outbox.jsonl'), '{"id":"half');
  const { messages } = await channel.read();
  assert.deepEqual(
    messages.map((m) => [m.from, m.text]),
    [
      ['user', 'hello'],
      ['jarvis', 'hi'],
    ],
  );
  assert.equal((await channel.read({ since: messages[0].at })).messages.length, 1);
  assert.equal(await mode(channel.dir), 0o700);
  assert.equal(await mode(path.join(channel.dir, 'inbox.jsonl')), 0o600);
});

test('returns at most the latest 50 messages', async (t) => {
  const channel = await channelIn(t);
  for (let i = 0; i < 55; i++) await channel.append({ type: 'message', text: `m${i}` });
  const { messages } = await channel.read();
  assert.deepEqual([messages.length, messages[0].text, messages.at(-1).text], [50, 'm5', 'm54']);
});

test('keeps the last good items while the file is half written', async (t) => {
  const channel = await channelIn(t);
  await channel.read();
  const file = path.join(channel.dir, 'items.json');
  await fs.writeFile(file, '{"PE-1":{"state":"needs-you"}}', { mode: 0o644 });
  assert.equal((await channel.read()).items['PE-1'].state, 'needs-you');
  assert.equal(await mode(file), 0o600);
  await fs.writeFile(file, '{"PE-1":');
  assert.equal((await channel.read()).items['PE-1'].state, 'needs-you');
  await fs.rm(file);
  assert.deepEqual((await channel.read()).items, {});
});

test('refuses a folder inside a git repository, even through a link', async (t) => {
  const root = await tmp(t);
  await fs.mkdir(path.join(root, 'repo', '.git'), { recursive: true });
  await fs.symlink(path.join(root, 'repo'), path.join(root, 'link'));
  for (const dir of [path.join(root, 'repo', 'a', 'b'), path.join(root, 'link', 'data')]) {
    await assert.rejects(createChannel({ dir }).read(), /git repository/);
    await assert.rejects(fs.stat(dir));
  }
});

async function server(t, options) {
  const channel = await channelIn(t);
  const inbox = createInbox({ channel, ...options });
  const srv = http.createServer(inbox.handle);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => srv.close());
  const { port } = srv.address();
  const host = `localhost:${port}`;
  const post = ({ body = { type: 'message', text: 'hi' }, headers = {}, method = 'POST' } = {}) =>
    new Promise((resolve, reject) => {
      const all = {
        host,
        origin: `http://${host}`,
        'content-type': 'application/json',
        'x-jarvis-token': inbox.token,
        ...headers,
      };
      for (const k of Object.keys(all)) if (all[k] === undefined) delete all[k];
      const req = http.request({ port, host: '127.0.0.1', path: '/inbox', method, headers: all }, (res) => {
        let data = '';
        res.on('data', (d) => {
          data += d;
        });
        res.on('end', () => resolve([res.statusCode, JSON.parse(data)]));
      });
      req.on('error', reject);
      req.end(typeof body === 'string' ? body : JSON.stringify(body));
    });
  return { post, channel };
}

test('POST appends only for this page with this token', async (t) => {
  const { post, channel } = await server(t);
  const [status, { record }] = await post();
  assert.equal(status, 201);
  assert.equal(record.text, 'hi');
  const refused = async (headers, code) => assert.equal((await post({ headers }))[0], code, JSON.stringify(headers));
  await refused({ host: 'evil.example' }, 403);
  await refused({ origin: undefined }, 403);
  await refused({ origin: 'http://evil.example' }, 403);
  await refused({ 'sec-fetch-site': 'cross-site' }, 403);
  await refused({ 'x-jarvis-token': undefined }, 403);
  await refused({ 'x-jarvis-token': 'a'.repeat(64) }, 403);
  await refused({ 'content-type': 'text/plain' }, 415);
  assert.equal((await post({ method: 'PUT' }))[0], 405);
  assert.equal((await post({ body: 'nope' }))[0], 400);
  assert.equal((await post({ body: { type: 'message', text: 'x', extra: 1 } }))[0], 400);
  assert.equal((await post({ body: 'x'.repeat(17 * 1024) }))[0], 413);
  assert.equal((await channel.read()).messages.length, 1);
});

test('a message to an agent needs one that is on the page', async (t) => {
  const { post, channel } = await server(t, { isAgent: (id) => id === 'shown' });
  assert.equal((await post({ body: { type: 'message', text: 'x', agentId: 'gone' } }))[0], 400);
  assert.equal((await post({ body: { type: 'message', text: 'x', agentId: 'shown' } }))[0], 201);
  assert.deepEqual(
    (await channel.read()).messages.map((m) => m.agentId),
    ['shown'],
  );
});

test('limits the rate, and recovers after the window', async (t) => {
  let time = 0;
  const { post } = await server(t, { max: 2, windowMs: 1000, now: () => time });
  assert.deepEqual([(await post())[0], (await post())[0], (await post())[0]], [201, 201, 429]);
  time = 1000;
  assert.equal((await post())[0], 201);
});

test('a failed write is reported without details', async (t) => {
  const inbox = createInbox({
    channel: {
      append: async () => {
        throw Object.assign(new Error('/private/path'), { code: 'EACCES' });
      },
    },
  });
  t.mock.method(console, 'error', () => {});
  const headers = {
    host: 'localhost:1',
    origin: 'http://localhost:1',
    'content-type': 'application/json',
    'x-jarvis-token': inbox.token,
  };
  const req = {
    method: 'POST',
    headers,
    socket: { localPort: 1 },
    async *[Symbol.asyncIterator]() {
      yield Buffer.from('{"type":"message","text":"x"}');
    },
  };
  let out;
  const res = {
    writeHead(status) {
      return {
        end: (body) => {
          out = [status, body];
        },
      };
    },
  };
  await inbox.handle(req, res);
  assert.deepEqual(out, [500, '{"error":"could not save"}']);
});

test('the CLI writes a reply from stdin', async (t) => {
  const channel = await channelIn(t);
  await cli(['reply', '--item', 'PE-1', '--to', 'abc'], ['done'], channel);
  const [m] = (await channel.read()).messages;
  assert.deepEqual([m.text, m.itemId, m.replyTo], ['done', 'PE-1', 'abc']);
  for (const args of [[], ['run'], ['reply', '--x', '1'], ['reply', '--item']])
    await assert.rejects(cli(args, ['x'], channel), InputError);

  const script = fileURLToPath(new URL('../channel.mjs', import.meta.url));
  const env = { ...process.env, JARVIS_DATA: channel.dir };
  assert.equal(spawnSync(process.execPath, [script, 'reply'], { input: 'from the shell', env }).status, 0);
  assert.equal(spawnSync(process.execPath, [script, 'reply'], { input: '', env }).status, 1);
  assert.equal((await channel.read()).messages.length, 2);
});

test('files what Jarvis asks, and refuses a draft that an approval could not carry', async (t) => {
  const channel = await channelIn(t);
  const ask = (id, entry) => cli(['ask', id], [typeof entry === 'string' ? entry : JSON.stringify(entry)], channel);
  await ask('A1', { action: 'Post it', draft: 'x'.repeat(4000) });
  await ask('A2', { question: 'Which?' });
  await assert.rejects(ask('A1', { action: 'Post it', draft: 'x'.repeat(4001) }), /has 4001 characters.*4000 at most/);
  await assert.rejects(ask('A1', { action: 'Post\nit' }), /one line/);
  await assert.rejects(ask('A1', '{'), /not JSON/);
  await assert.rejects(ask('../x', {}), /bad item id/);
  const { items } = await channel.read();
  assert.deepEqual([items.A1.draft.length, items.A2.question], [4000, 'Which?']);
  assert.equal(await mode(path.join(channel.dir, 'items.json')), 0o600);
  assert.deepEqual((await fs.readdir(channel.dir)).sort(), ['items.json']);
  await fs.writeFile(path.join(channel.dir, 'items.json'), '{"A1":');
  await assert.rejects(ask('A3', {}), SyntaxError); // never overwrites what it cannot read
});

test('an answer is kept however long the file has grown, also after a restart', async (t) => {
  const channel = await channelIn(t);
  await channel.append({ type: 'approve', itemId: 'A', action: 'Post it', text: 'One' });
  const filler = `${JSON.stringify({ id: 'f', at: 5, type: 'message', text: 'x'.repeat(4000) })}\n`;
  await fs.appendFile(path.join(channel.dir, 'inbox.jsonl'), filler.repeat(600)); // over 2 MB
  const again = createChannel({ dir: channel.dir });
  for (let i = 0; i < 2; i += 1)
    assert.deepEqual(
      (await again.read()).answers.map((a) => a.text),
      ['One'],
    );
});

test('an answer about an item is kept however many messages follow', async (t) => {
  const channel = await channelIn(t);
  await channel.append({ type: 'drop', itemId: 'A' });
  for (let i = 0; i < 60; i += 1) await channel.append({ type: 'message', text: `note ${i}` });
  const { messages, answers } = await channel.read();
  assert.equal(messages.length, 50);
  assert.deepEqual(
    answers.map((a) => [a.type, a.itemId]),
    [['drop', 'A']],
  );
});
