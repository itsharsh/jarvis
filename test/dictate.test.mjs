import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { audioContext, clean, createDictation, hints, samples, toWav } from '../dictate.mjs';

const pcm = (count, value = 8000) => {
  const b = Buffer.alloc(count * 2);
  for (let i = 0; i < count; i++) b.writeInt16LE(value, i * 2);
  return b;
};

// A stand-in for whisper-cli: a shell script, so arguments and files are exercised for real.
async function setup(
  t,
  { script = 'echo " [BLANK_AUDIO] hello world (silence)"', model = true, env = {}, ...options } = {},
) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dict-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'data');
  const bin = path.join(root, 'whisper-cli');
  await fs.mkdir(path.join(dir, 'models'), { recursive: true });
  await fs.writeFile(
    bin,
    `#!/bin/sh\nprintf '%s\\n' "$@" > '${root}/args'\nls -l "$4" | cut -c1-10 > '${root}/mode'\n${script}\n`,
    { mode: 0o755 },
  );
  if (model) await fs.writeFile(path.join(dir, 'models', 'ggml-large-v3-turbo-q5_0.bin'), 'x');
  await fs.writeFile(path.join(dir, 'dictate-leftover.wav'), 'old');
  const dictation = createDictation({ token: 'tok', dir, env, bins: [bin], ...options });
  const srv = http.createServer(dictation.handle);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => srv.close());
  const { port } = srv.address();
  const post = (body = toWav(pcm(16000)), headers = {}, method = 'POST') =>
    new Promise((resolve, reject) => {
      const all = {
        host: `localhost:${port}`,
        origin: `http://localhost:${port}`,
        'content-type': 'audio/wav',
        'x-jarvis-token': 'tok',
        ...headers,
      };
      for (const k of Object.keys(all)) if (all[k] === undefined) delete all[k];
      const req = http.request({ host: '127.0.0.1', port, method, path: '/dictate', headers: all }, (res) => {
        let data = '';
        res.on('data', (d) => {
          data += d;
        });
        res.on('end', () => resolve([res.statusCode, JSON.parse(data)]));
      });
      req.on('error', reject);
      req.end(body);
    });
  const audioLeft = async () => (await fs.readdir(dir)).filter((f) => f.endsWith('.wav'));
  return { root, dir, post, audioLeft };
}

test('accepts only 16 kHz mono 16-bit WAV of up to two minutes', () => {
  assert.equal(samples(toWav(pcm(100))).length, 200);
  const extra = Buffer.concat([
    toWav(pcm(1)).subarray(0, 36),
    Buffer.from('FLLR\x01\0\0\0x\0'),
    toWav(pcm(1)).subarray(36),
  ]);
  assert.equal(samples(extra).length, 2);
  const changed = (at, value) => {
    const w = toWav(pcm(10));
    w.writeUInt16LE(value, at);
    return w;
  };
  for (const bad of [
    Buffer.from('nope'),
    changed(20, 3),
    changed(22, 2),
    changed(24, 8000),
    changed(34, 8),
    changed(40, 999),
    toWav(pcm(0)),
    toWav(pcm(120 * 16000 + 1)),
    toWav(pcm(10)).subarray(0, 36),
  ])
    assert.equal(samples(bad), null);
});

test('removes silence notes and builds hints from product and ticket names', () => {
  assert.equal(clean(' [BLANK_AUDIO]\n Ship it (Silence) *sighs* ♪ (maybe) '), 'Ship it (maybe)');
  const text = hints({
    products: [
      { name: 'Acme', verticals: [{ name: 'Commerce', tickets: [{ key: 'PE-12', title: 'private title' }] }] },
    ],
  });
  assert.match(text, /Acme, Commerce, PE-12\.$/);
  assert.doesNotMatch(text, /private/);
  assert.ok(hints({ n: Array.from({ length: 500 }, (_, i) => `PE-${i}`) }).length <= 501);
});

test('transcribes, then deletes the audio and earlier leftovers', async (t) => {
  const { root, post, audioLeft } = await setup(t);
  assert.deepEqual(await post(), [200, { text: 'hello world' }]);
  assert.deepEqual(await audioLeft(), []);
  const args = (await fs.readFile(path.join(root, 'args'), 'utf8')).split('\n');
  assert.deepEqual([args[0], args[2], args[4], args[5]], ['-m', '-f', '-l', 'en']);
  assert.equal((await fs.readFile(path.join(root, 'mode'), 'utf8')).trim(), '-rw-------');
});

test('silence gives no text without running whisper', async (t) => {
  const { root, post } = await setup(t);
  assert.deepEqual(await post(toWav(pcm(16000, 10))), [200, { text: '' }]);
  await assert.rejects(fs.stat(path.join(root, 'args')));
});

test('refuses other sites, tokens, types, methods and bodies', async (t) => {
  const { post, root } = await setup(t);
  const status = async (...a) => (await post(...a))[0];
  const body = toWav(pcm(10));
  assert.equal(await status(body, { host: 'evil.example' }), 403);
  assert.equal(await status(body, { origin: undefined }), 403);
  assert.equal(await status(body, { origin: 'http://evil.example' }), 403);
  assert.equal(await status(body, { 'sec-fetch-site': 'cross-site' }), 403);
  assert.equal(await status(body, { 'x-jarvis-token': 'bad' }), 403);
  assert.equal(await status(body, { 'content-type': 'text/plain' }), 415);
  assert.equal(await status(body, {}, 'PUT'), 405);
  assert.equal(await status(Buffer.from('hello')), 400);
  assert.equal(await status(Buffer.alloc(4 * 1024 * 1024)), 413);
  await assert.rejects(fs.stat(path.join(root, 'args')));
  assert.throws(() => createDictation({}), /token/);
});

test('refuses a caller that is not on this computer', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dict-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const dictation = createDictation({ token: 'tok', dir });
  await dictation.ready;
  let status;
  await dictation.handle(
    { headers: {}, socket: { remoteAddress: '10.0.0.5' } },
    {
      writeHead(s) {
        status = s;
        return { end() {} };
      },
    },
  );
  assert.equal(status, 403);
});

test('says when the program or model is missing', async (t) => {
  const noModel = await setup(t, { model: false });
  assert.deepEqual(await noModel.post(), [
    503,
    {
      error:
        'Voice is not set up on this computer: the speech model is missing. In the Jarvis folder run: npm run voice:model (one download, about 570 MB).',
    },
  ]);
  const ownModel = await setup(t, { env: { JARVIS_WHISPER_MODEL: '/nonexistent/model.bin' } });
  assert.match((await ownModel.post())[1].error, /the speech model is missing\. Check JARVIS_WHISPER_MODEL\.$/);
  const noBin = await setup(t, { bins: ['/nonexistent/whisper-cli'] });
  assert.deepEqual(await noBin.post(), [
    503,
    {
      error:
        'Voice is not set up on this computer: whisper-cli is missing. Install whisper.cpp (on macOS: brew install whisper-cpp).',
    },
  ]);
  // A path set by hand is not fixed by installing anything.
  const ownBin = await setup(t, { env: { JARVIS_WHISPER_BIN: '/nonexistent/whisper-cli' } });
  assert.match((await ownBin.post())[1].error, /whisper-cli is missing\. Check JARVIS_WHISPER_BIN\.$/);
  const ownServer = await setup(t, { env: { JARVIS_WHISPER_SERVER_BIN: '/nonexistent/whisper-server' } });
  assert.match(
    (await ownServer.post(undefined, { 'x-jarvis-live': 'draft' }))[1].error,
    /whisper-server is missing\. Check JARVIS_WHISPER_SERVER_BIN\.$/,
  );
  const emptyModel = await setup(t, { model: false });
  await fs.writeFile(path.join(emptyModel.dir, 'models', 'ggml-large-v3-turbo-q5_0.bin'), '');
  assert.match((await emptyModel.post())[1].error, /the speech model is missing/);
  // Silence is asked first, to find this out before anything is said.
  assert.equal((await noModel.post(toWav(pcm(1600, 0))))[0], 503);
});

test('one at a time', async (t) => {
  const { post } = await setup(t, { script: 'sleep 0.5; echo ok' });
  const results = await Promise.all([post(), post()]);
  assert.deepEqual(results.map((r) => r[0]).sort(), [200, 429]);
  assert.equal((await post())[0], 200);
});

test('a failure or timeout deletes the audio and logs neither audio nor text', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const failing = await setup(t, { script: 'echo secret words; echo secret words >&2; exit 1' });
  assert.equal((await failing.post())[0], 500);
  const slow = await setup(t, { script: 'exec sleep 5', timeoutMs: 100 });
  assert.equal((await slow.post())[0], 504);
  assert.deepEqual([await failing.audioLeft(), await slow.audioLeft()], [[], []]);
  assert.doesNotMatch(JSON.stringify(log.mock.calls.map((c) => c.arguments)), /secret|wav|prompt/);
});

// A stand-in for whisper-server on its socket, started the same way.
const SERVER = `#!/usr/bin/env node
const fs = require('node:fs');
const socket = process.argv.at(-1);
require('node:http')
  .createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      if (req.method === 'POST') fs.writeFileSync(__dirname + '/seen', body);
      res.end(req.method === 'POST' ? JSON.stringify({ text: ' live words [BLANK_AUDIO]' }) : 'up');
    });
  })
  .listen(socket, () => fs.writeFileSync(__dirname + '/running', process.pid + ' ' + process.argv.slice(2).join(' ')));
`;

const alive = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
const until = async (check) => {
  for (let i = 0; i < 200 && !(await check()); i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(await check());
};

async function liveSetup(t, { idleMs } = {}) {
  const bins = await fs.mkdtemp(path.join(os.tmpdir(), 'ws-'));
  t.after(() => fs.rm(bins, { recursive: true, force: true }));
  const server = path.join(bins, 'whisper-server');
  await fs.writeFile(server, SERVER, { mode: 0o755 });
  const run = await setup(t, { serverBins: [server], idleMs });
  const started = async () => {
    const [pid, ...args] = (await fs.readFile(path.join(bins, 'running'), 'utf8')).split(' ');
    return { pid: Number(pid), args, socket: args.at(-1) };
  };
  return { ...run, bins, started };
}

test('live words come from a server on a private socket that does not outlive the dictation', async (t) => {
  const { post, started, bins, audioLeft } = await liveSetup(t, { idleMs: 300 });
  const live = (kind, body) => post(body, { 'x-jarvis-live': kind });
  assert.deepEqual(await live('draft', toWav(pcm(1600, 0))), [200, { text: '' }]); // silence only starts it
  const { pid, args, socket } = await started();
  await assert.rejects(fs.stat(path.join(bins, 'seen')));
  assert.equal(args.includes('--port'), false);
  assert.equal((await fs.stat(path.dirname(socket))).mode & 0o777, 0o700);
  assert.deepEqual(await live('draft'), [200, { text: 'live words' }]);
  const sent = await fs.readFile(path.join(bins, 'seen'), 'latin1');
  assert.match(sent, /name="audio_ctx"\r\n\r\n768\r\n/);
  assert.match(sent, /name="prompt"\r\n\r\nJarvis/);
  assert.deepEqual(await audioLeft(), []);
  await until(() => !alive(pid));
  await until(() =>
    fs.stat(path.dirname(socket)).then(
      () => false,
      () => true,
    ),
  );
});

test('live text keeps the same checks and says when the server is missing', async (t) => {
  const { post } = await setup(t, { serverBins: ['/nonexistent'] });
  assert.equal((await post(undefined, { 'x-jarvis-live': 'draft', 'x-jarvis-token': 'bad' }))[0], 403);
  assert.deepEqual(await post(undefined, { 'x-jarvis-live': 'draft' }), [
    503,
    {
      error:
        'Voice is not set up on this computer: whisper-server is missing. Install whisper.cpp (on macOS: brew install whisper-cpp).',
    },
  ]);
  assert.deepEqual([audioContext('phrase', 32000), audioContext('draft', 32000 * 20)], [0, 1128]);
});

test('the server goes away when this process is killed', async (t) => {
  const bins = await fs.mkdtemp(path.join(os.tmpdir(), 'ws-'));
  t.after(() => fs.rm(bins, { recursive: true, force: true }));
  const server = path.join(bins, 'whisper-server');
  await fs.writeFile(server, SERVER, { mode: 0o755 });
  const module = new URL('../whisper-server.mjs', import.meta.url).href;
  const code = `const { createWhisperServer } = await import(${JSON.stringify(module)});
    await createWhisperServer().transcribe({ bin: ${JSON.stringify(server)}, args: [] });
    setInterval(() => {}, 1000);`;
  const parent = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: 'ignore' });
  t.after(() => parent.kill('SIGKILL'));
  const read = () => fs.readFile(path.join(bins, 'running'), 'utf8').catch(() => '');
  await until(async () => (await read()) !== '');
  const pid = Number((await read()).split(' ')[0]);
  assert.ok(alive(pid));
  parent.kill('SIGKILL');
  await until(() => !alive(pid));
});
