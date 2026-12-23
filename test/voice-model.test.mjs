import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { MODEL } from '../dictate.mjs';
import { fetchModel, isMain, MODEL_URL } from '../voice-model.mjs';

const BODY = 'weights';
const SUM = createHash('sha256').update(BODY).digest('hex');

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
  const run = (request, options) =>
    fetchModel({ dir, env: {}, request, sha256: SUM, bytes: BODY.length, log: (line) => said.push(line), ...options });
  const file = path.join(dir, MODEL);
  return { root, dir, file, folder: path.dirname(file), said, asked, answer, run };
}

test('fetches the speech model once, privately, into the data folder', async (t) => {
  const { dir, file, folder, said, asked, answer, run } = await setup(t);
  assert.equal(await run(answer(200, BODY)), file);
  assert.deepEqual(asked, [MODEL_URL]);
  assert.match(
    MODEL_URL,
    /^https:\/\/huggingface\.co\/ggerganov\/whisper\.cpp\/resolve\/[0-9a-f]{40}\/ggml-large-v3-turbo-q5_0\.bin$/,
  );
  assert.equal(await fs.readFile(file, 'utf8'), BODY);
  const mode = async (f) => (await fs.stat(f)).mode & 0o777;
  assert.deepEqual([await mode(file), await mode(folder), await mode(dir)], [0o600, 0o700, 0o700]);
  assert.match(said.join('\n'), /^Downloading.*\n100%\nVoice is ready/);
  // A second run asks for nothing.
  assert.equal(await run(answer(500, '')), file);
  assert.equal(asked.length, 1);
  assert.match(said.at(-1), /already there/);
});

test('keeps nothing from a download that failed, broke off or is not the model', async (t) => {
  const { file, folder, answer, run } = await setup(t);
  await assert.rejects(run(answer(404, 'no')), /download failed \(404\)/);
  await assert.rejects(run(answer(200, 'other')), /not the expected file/);
  const broken = new ReadableStream({
    pull(controller) {
      controller.enqueue(new TextEncoder().encode('wei'));
      controller.error(new Error('connection lost'));
    },
  });
  await assert.rejects(
    run(async () => new Response(broken)),
    /connection lost/,
  );
  assert.deepEqual(await fs.readdir(folder), []);
  await assert.rejects(fs.stat(file));
});

test('replaces a model that is not whole, and clears what a stopped download left', async (t) => {
  const { file, folder, asked, answer, run } = await setup(t);
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(file, ''); // a zero-byte file is not the model
  await fs.writeFile(`${file}.part`, 'half');
  await fs.writeFile(`${file}.part-earlier`, 'half');
  await fs.writeFile(`${file}.part-of-another-run`, 'half');
  const hourAgo = new Date(Date.now() - 3_600_000);
  for (const old of ['.part', '.part-earlier']) await fs.utimes(file + old, hourAgo, hourAgo);
  assert.equal(await run(answer(200, BODY)), file);
  assert.equal(asked.length, 1);
  assert.equal(await fs.readFile(file, 'utf8'), BODY);
  // The part another run is still writing is left alone.
  assert.deepEqual((await fs.readdir(folder)).sort(), [
    path.basename(file),
    `${path.basename(file)}.part-of-another-run`,
  ]);
});

test('two runs at once both end with the whole model', async (t) => {
  const { file, folder, run } = await setup(t);
  const slow = async () =>
    new Response(
      new ReadableStream({
        async start(controller) {
          for (const piece of ['wei', 'ghts']) {
            await new Promise((r) => setTimeout(r, 20));
            controller.enqueue(new TextEncoder().encode(piece));
          }
          controller.close();
        },
      }),
    );
  assert.deepEqual(await Promise.all([run(slow), run(slow)]), [file, file]);
  assert.equal(await fs.readFile(file, 'utf8'), BODY);
  assert.deepEqual(await fs.readdir(folder), [path.basename(file)]);
});

test('says so, before downloading, when something else has the model\u2019s name', async (t) => {
  const { file, asked, answer, run } = await setup(t);
  await fs.mkdir(file, { recursive: true });
  await assert.rejects(run(answer(200, BODY)), /is not a file\. Remove it/);
  assert.deepEqual(asked, []);
});

test('downloads nothing when the model is read from elsewhere, or the folder is in a git repository', async (t) => {
  const { dir, asked, answer, run } = await setup(t);
  await assert.rejects(
    run(answer(200, BODY), { env: { JARVIS_WHISPER_MODEL: '/somewhere/model.bin' } }),
    /JARVIS_WHISPER_MODEL is set/,
  );
  await fs.mkdir(path.join(dir, '.git'), { recursive: true });
  await assert.rejects(run(answer(200, BODY)), /inside a git repository/);
  assert.deepEqual(asked, []);
});

test('runs only when started as the program, also through a symlink', async (t) => {
  const { root } = await setup(t);
  const here = fileURLToPath(new URL('../voice-model.mjs', import.meta.url));
  const link = path.join(root, 'link.mjs');
  await fs.symlink(here, link);
  assert.deepEqual(
    [isMain(here), isMain(link), isMain(fileURLToPath(import.meta.url)), isMain(undefined), isMain('/nonexistent')],
    [true, true, false, false, false],
  );
});
