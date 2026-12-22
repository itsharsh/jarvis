import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { MODEL } from '../dictate.mjs';
import { fetchModel, MODEL_URL } from '../voice-model.mjs';

async function setup(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'model-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'data');
  const said = [];
  const asked = [];
  const answer = (status, body) => async (url) => {
    asked.push(url);
    return new Response(body, { status });
  };
  const run = (request, sha256) => fetchModel({ dir, request, sha256, log: (line) => said.push(line) });
  return { dir, file: path.join(dir, MODEL), said, asked, answer, run };
}
const SUM = 'f'.repeat(64); // of nothing

test('fetches the speech model once, privately, into the data folder', async (t) => {
  const { dir, file, said, asked, answer, run } = await setup(t);
  const { createHash } = await import('node:crypto');
  const sum = createHash('sha256').update('weights').digest('hex');
  assert.equal(await run(answer(200, 'weights'), sum), file);
  assert.deepEqual(asked, [MODEL_URL]);
  assert.match(
    MODEL_URL,
    /^https:\/\/huggingface\.co\/ggerganov\/whisper\.cpp\/resolve\/[0-9a-f]{40}\/ggml-large-v3-turbo-q5_0\.bin$/,
  );
  assert.equal(await fs.readFile(file, 'utf8'), 'weights');
  assert.deepEqual(
    [
      (await fs.stat(file)).mode & 0o777,
      (await fs.stat(path.dirname(file))).mode & 0o777,
      (await fs.stat(dir)).mode & 0o777,
    ],
    [0o600, 0o700, 0o700],
  );
  assert.match(said.join('\n'), /Downloading.*\n.*Voice is ready/);
  // A second run asks for nothing.
  assert.equal(await run(answer(500, ''), sum), file);
  assert.equal(asked.length, 1);
  assert.match(said.at(-1), /already there/);
});

test('keeps nothing from a download that failed or is not the model', async (t) => {
  const { file, answer, run } = await setup(t);
  await assert.rejects(run(answer(404, 'no')), /download failed \(404\)/);
  await assert.rejects(run(answer(200, 'other'), SUM), /not the expected file/);
  assert.deepEqual(await fs.readdir(path.dirname(file)), []);
});

test('refuses a data folder inside a git repository', async (t) => {
  const { dir, answer, run } = await setup(t);
  await fs.mkdir(path.join(dir, '.git'), { recursive: true });
  await assert.rejects(run(answer(200, 'weights')), /inside a git repository/);
});
