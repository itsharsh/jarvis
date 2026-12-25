import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fetchVoice, FILES, FOLDER, installed, voiceFile } from '../voice-natural.mjs';

const made = (name, body) => ({ name, bytes: body.length, sha256: createHash('sha256').update(body).digest('hex') });
const BODIES = { 'config.json': '{}', 'onnx/model_quantized.onnx': 'weights', 'voices/bf_emma.bin': 'styles' };
const files = Object.entries(BODIES).map(([name, body]) => made(name, body));

async function setup(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'natural-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'data');
  const asked = [];
  const said = [];
  const nameOf = (url) => url.split(/\/resolve\/[0-9a-f]{40}\//)[1];
  const good = async (url) => {
    asked.push(url);
    return new Response(BODIES[nameOf(url)]);
  };
  const run = (request = good) => fetchVoice({ dir, files, request, log: (line) => said.push(line) });
  const left = async () =>
    (await fs.readdir(path.join(dir, FOLDER), { recursive: true, withFileTypes: true }))
      .filter((f) => f.isFile())
      .map((f) => path.relative(path.join(dir, FOLDER), path.join(f.parentPath, f.name)))
      .sort();
  return { dir, asked, said, nameOf, good, run, left };
}

test('every file of the natural voice is pinned: revision, size and checksum', () => {
  assert.ok(FILES.some((f) => f.name === 'onnx/model_quantized.onnx'));
  assert.ok(FILES.some((f) => f.name.startsWith('voices/')));
  for (const { name, bytes, sha256 } of FILES) {
    assert.match(name, /^([a-z]+\/)?\w+\.(json|onnx|bin)$/);
    assert.match(sha256, /^[0-9a-f]{64}$/);
    assert.ok(bytes > 0);
  }
});

test('fetches the voice once, privately, from one fixed revision', async (t) => {
  const { dir, asked, said, run, left } = await setup(t);
  assert.equal(await installed(dir, files), false);
  await run();
  for (const url of asked)
    assert.match(url, /^https:\/\/huggingface\.co\/onnx-community\/Kokoro-82M-v1\.0-ONNX\/resolve\/[0-9a-f]{40}\//);
  assert.deepEqual(await left(), Object.keys(BODIES));
  assert.equal(await installed(dir, files), true);
  const mode = async (name) => (await fs.stat(path.join(dir, FOLDER, name))).mode & 0o777;
  assert.deepEqual([await mode('voices/bf_emma.bin'), await mode('voices'), await mode('.')], [0o600, 0o700, 0o700]);
  assert.match(said.at(-1), /ready/);
  await run();
  assert.equal(asked.length, files.length);
});

test('keeps nothing from a file that failed or is not the expected one, and is not installed then', async (t) => {
  const { dir, nameOf, good, run, left } = await setup(t);
  const spoilt = (answer) => (url) => (nameOf(url).startsWith('onnx/') ? answer() : good(url));
  await assert.rejects(run(spoilt(async () => new Response('no', { status: 404 }))), /download failed \(404\)/);
  await assert.rejects(run(spoilt(async () => new Response('WEIGHTS'))), /not the expected file/);
  assert.deepEqual(await left(), ['config.json']);
  assert.equal(await installed(dir, files), false);
  await run(); // carries on with what is missing
  assert.equal(await installed(dir, files), true);
});

test('replaces a file that has the right size and the wrong content', async (t) => {
  const { dir, asked, run } = await setup(t);
  await run();
  const file = path.join(dir, FOLDER, 'onnx/model_quantized.onnx');
  await fs.writeFile(file, 'WEIGHTS');
  asked.length = 0;
  await run();
  assert.deepEqual([asked.length, await fs.readFile(file, 'utf8')], [1, 'weights']);
});

test('two runs at once both end with the whole voice', async (t) => {
  const { dir, good, run, left } = await setup(t);
  const slow = async (url) => {
    await new Promise((r) => setTimeout(r, 20));
    return good(url);
  };
  await Promise.all([run(slow), run(slow)]);
  assert.deepEqual(await left(), Object.keys(BODIES));
  assert.equal(await installed(dir, files), true);
});

test('opens only the files on the list, and only when they are whole', async (t) => {
  const { dir, run } = await setup(t);
  await run();
  const read = async (name) => {
    const found = await voiceFile(dir, name, files);
    await found?.handle.close();
    return found?.bytes ?? null;
  };
  assert.equal(await read('config.json'), 2);
  for (const name of ['', 'other.json', '../kokoro/config.json', '/config.json', 'voices', 'constructor'])
    assert.equal(await read(name), null, name);
  await fs.writeFile(path.join(dir, FOLDER, 'config.json'), '');
  assert.equal(await read('config.json'), null);
  await fs.rm(path.join(dir, FOLDER, 'config.json'));
  await fs.mkdir(path.join(dir, FOLDER, 'config.json'));
  assert.equal(await read('config.json'), null);
});
