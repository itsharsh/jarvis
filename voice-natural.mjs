// npm run voice:natural: fetches, once, a voice that sounds natural and that you can interrupt by speaking.
// Optional: without it Jarvis uses the voice your system has.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createChannel } from './channel.mjs';
import { config } from './config.mjs';
import { download } from './download.mjs';
import { isMain } from './voice-model.mjs';

export const FOLDER = 'models/kokoro';
// Kokoro-82M (Apache-2.0) for the browser, at a fixed revision so the files cannot change under us.
const SOURCE =
  'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231/';
/** Everything the voice needs, and all the server hands out from its folder. */
export const FILES = [
  {
    name: 'config.json',
    bytes: 44,
    sha256: 'df34b4f930b23447cd4dc410fabfb42eb3f24e803e6c3f97d618fb359380a36f',
  },
  {
    name: 'tokenizer.json',
    bytes: 3_497,
    sha256: '77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34',
  },
  {
    name: 'tokenizer_config.json',
    bytes: 113,
    sha256: 'be1cb066d6ef6b074b3f15e6a6dd21ac88ff3cdaedf325f0aaed686c70f75d20',
  },
  {
    name: 'onnx/model_quantized.onnx',
    bytes: 92_361_116,
    sha256: 'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478',
  },
  {
    name: 'voices/bf_emma.bin', // British English; Kokoro has no Indian English voice
    bytes: 522_240,
    sha256: '669fe0647f9dd04fcab92f1439a40eeb4c8b4ab1f82e4996fe3d918ce4a63b73',
  },
];

/** The open file and its size, for a name on the list whose file is whole; null for anything else. */
export async function voiceFile(dir, name, files = FILES) {
  const wanted = files.find((f) => f.name === name);
  const handle = wanted && (await fs.open(path.join(dir, FOLDER, name)).catch(() => null));
  if (!handle) return null;
  const found = await handle.stat();
  if (found.isFile() && found.size === wanted.bytes) return { handle, bytes: wanted.bytes };
  await handle.close();
  return null;
}

/** True when every file is there and whole. */
export async function installed(dir, files = FILES) {
  for (const { name } of files) {
    const found = await voiceFile(dir, name, files);
    if (!found) return false;
    await found.handle.close();
  }
  return true;
}

export async function fetchVoice({
  dir = config.data,
  files = FILES,
  request = fetch,
  log = console.log,
  now = Date.now,
} = {}) {
  await createChannel({ dir }).read(); // makes the private folder, and refuses one inside a git repository
  const folder = path.join(dir, FOLDER);
  for (const { name, bytes, sha256 } of files)
    await download({
      url: SOURCE + name,
      file: path.join(folder, name),
      bytes,
      sha256,
      verify: true, // small enough to read again: under a second
      request,
      now,
      begin: () => log(`Downloading ${name} (${bytes < 1e6 ? 'under 1' : Math.round(bytes / 1e6)} MB) to ${folder}`),
      progress: (percent) => bytes > 1e7 && log(`${percent}%`),
    });
  log('The natural voice is ready: reload the page and click Jarvis.');
}

/* node:coverage ignore next 5 */
if (isMain(process.argv[1], fileURLToPath(import.meta.url)))
  fetchVoice().catch((e) => {
    console.error(`Could not get the natural voice: ${e.message}`);
    process.exitCode = 1;
  });
