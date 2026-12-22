// npm run voice:model: fetches, once, the speech model that turns what you say into text on this computer.
// It is the only thing here that downloads anything, and it runs only when you start it.
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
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
export const MODEL_URL = `https://huggingface.co/ggerganov/whisper.cpp/resolve/${REVISION}/${path.basename(MODEL)}`;

/** Puts the model in the private data folder and resolves with its path. A model already there is kept. */
export async function fetchModel({ dir = config.data, request = fetch, sha256 = SHA256, log = console.log } = {}) {
  const file = path.join(dir, MODEL);
  await createChannel({ dir }).read(); // makes the private folder, and refuses one inside a git repository
  if (await fs.stat(file).catch(() => null)) {
    log(`The speech model is already there: ${file}`);
    return file;
  }
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  log(`Downloading the speech model (about 570 MB) to ${file}`);
  const part = `${file}.part`;
  try {
    const res = await request(MODEL_URL);
    if (!res.ok || !res.body) throw new Error(`download failed (${res.status})`);
    const sum = createHash('sha256');
    const hashed = new Transform({
      transform(chunk, _encoding, done) {
        sum.update(chunk);
        done(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(res.body), hashed, createWriteStream(part, { mode: 0o600 }));
    if (sum.digest('hex') !== sha256) throw new Error('the download is not the expected file; nothing was kept');
    await fs.rename(part, file);
  } catch (e) {
    await fs.rm(part, { force: true });
    throw e;
  }
  log('Voice is ready: click Jarvis on the page and speak.');
  return file;
}

/* node:coverage ignore next 6 */
if (process.argv[1] === fileURLToPath(import.meta.url))
  fetchModel().catch((e) => {
    console.error(`Could not get the speech model: ${e.message}`);
    process.exitCode = 1;
  });
