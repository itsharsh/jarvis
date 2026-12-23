// npm run voice:model: fetches, once, the speech model that turns what you say into text on this computer.
// It is the only thing here that downloads anything, and it runs only when you start it.
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream, realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { createChannel } from './channel.mjs';
import { config } from './config.mjs';
import { MODEL } from './dictate.mjs';

// whisper.cpp's own copy of large-v3-turbo (MIT), at a fixed revision so the file cannot change under us.
const REVISION = '5359861c739e955e79d9a303bcbc70fb988958b1';
const SHA256 = '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2';
const BYTES = 574_041_195;
const STALE_MS = 10 * 60_000; // a download writes all the time, so a part this old was abandoned
export const MODEL_URL = `https://huggingface.co/ggerganov/whisper.cpp/resolve/${REVISION}/${path.basename(MODEL)}`;

/**
 * Puts the model in the private data folder and resolves with its path. A whole model already there is
 * kept. The download goes to a file of its own name, and takes the model's name only once its checksum
 * is right, so the server never reads half a model or another file.
 */
export async function fetchModel({
  dir = config.data,
  env = process.env,
  request = fetch,
  sha256 = SHA256,
  bytes = BYTES,
  log = console.log,
  now = Date.now,
} = {}) {
  if (env.JARVIS_WHISPER_MODEL)
    throw new Error('JARVIS_WHISPER_MODEL is set, so Jarvis reads the model from there. Unset it to use this one.');
  const file = path.join(dir, MODEL);
  const folder = path.dirname(file);
  await createChannel({ dir }).read(); // makes the private folder, and refuses one inside a git repository
  await fs.mkdir(folder, { recursive: true, mode: 0o700 });
  // What a download that was stopped left behind. One still being written belongs to another run.
  for (const name of await fs.readdir(folder)) {
    if (!name.startsWith(`${path.basename(file)}.part`)) continue;
    const left = path.join(folder, name);
    if (now() - (await fs.stat(left)).mtimeMs > STALE_MS) await fs.rm(left, { force: true });
  }
  const there = await fs.stat(file).catch(() => null);
  if (there && !there.isFile()) throw new Error(`${file} is not a file. Remove it, then run this again.`);
  if (there?.size === bytes) {
    log(`The speech model is already there: ${file}`);
    return file;
  }
  log(`Downloading the speech model (about 570 MB) to ${file}`);
  const part = `${file}.part-${randomUUID()}`;
  try {
    const res = await request(MODEL_URL);
    if (!res.ok || !res.body) throw new Error(`download failed (${res.status})`);
    const sum = createHash('sha256');
    let got = 0;
    let tenths = 0;
    const checked = new Transform({
      transform(chunk, _encoding, done) {
        sum.update(chunk);
        got += chunk.length;
        const done10 = Math.min(10, Math.floor((got * 10) / bytes));
        if (done10 > tenths) log(`${(tenths = done10) * 10}%`);
        done(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(res.body), checked, createWriteStream(part, { flags: 'wx', mode: 0o600 }));
    if (sum.digest('hex') !== sha256) throw new Error('the download is not the expected file; nothing was kept');
    await fs.rename(part, file);
  } catch (e) {
    await fs.rm(part, { force: true });
    throw e;
  }
  log('Voice is ready: click Jarvis on the page and speak.');
  return file;
}

/** True when this file is what `node` was started with, also through a symlink. */
export const isMain = (argv1, here = fileURLToPath(import.meta.url)) => {
  try {
    return Boolean(argv1) && realpathSync(argv1) === realpathSync(here);
  } catch {
    return false;
  }
};

/* node:coverage ignore next 5 */
if (isMain(process.argv[1]))
  fetchModel().catch((e) => {
    console.error(`Could not get the speech model: ${e.message}`);
    process.exitCode = 1;
  });
