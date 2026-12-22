// npm run voice:model: fetches, once, the speech model that turns what you say into text on this computer.
// It and voice:natural are the only things here that download anything, and only when you start them.
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createChannel } from './channel.mjs';
import { config } from './config.mjs';
import { MODEL } from './dictate.mjs';
import { download } from './download.mjs';

// whisper.cpp's own copy of large-v3-turbo (MIT), at a fixed revision so the file cannot change under us.
const REVISION = '5359861c739e955e79d9a303bcbc70fb988958b1';
const SHA256 = '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2';
const BYTES = 574_041_195;
export const MODEL_URL = `https://huggingface.co/ggerganov/whisper.cpp/resolve/${REVISION}/${path.basename(MODEL)}`;

/**
 * Puts the model in the private data folder and resolves with its path. A whole model already there is kept.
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
  await createChannel({ dir }).read(); // makes the private folder, and refuses one inside a git repository
  const fetched = await download({
    url: MODEL_URL,
    file,
    bytes,
    sha256,
    request,
    now,
    begin: () => log(`Downloading the speech model (about 570 MB) to ${file}`),
    progress: (percent) => log(`${percent}%`),
  });
  if (!fetched) {
    log(`The speech model is already there: ${file}`);
    return file;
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
