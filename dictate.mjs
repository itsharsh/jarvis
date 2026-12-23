// POST /dictate: turns a short recording from the page into text with whisper.cpp on this computer.
// Nothing leaves the computer. Audio stays in memory or a private temp file; neither audio nor text is logged.
// With `x-jarvis-live` (words written while you speak) it goes to a short-lived whisper-server instead.
import { execFile } from 'node:child_process';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createChannel } from './channel.mjs';
import { config, HOSTS } from './config.mjs';
import { createWhisperServer } from './whisper-server.mjs';

const RATE = 16_000;
const MAX_SECONDS = 120;
const MAX_BODY = 44 + MAX_SECONDS * RATE * 2 + 4096; // header plus room for extra WAV chunks
const SILENT_PEAK = 300; // of 32767; quieter than any speech, and whisper invents words for silence
const MAX_PROMPT = 500;
const WORDS = ['Jarvis', ...config.words];
const BINS = ['/opt/homebrew/bin/whisper-cli', '/usr/local/bin/whisper-cli'];
const SERVER_BINS = ['/opt/homebrew/bin/whisper-server', '/usr/local/bin/whisper-server'];
export const MODEL = path.join('models', 'ggml-large-v3-turbo-q5_0.bin');
const TEMP = /^dictate-[\w-]+\.wav$/;
const LOOPBACK = /^(127\.|::1$|::ffff:127\.)/;

/** The samples of a 16 kHz mono 16-bit WAV of at most two minutes, or null for anything else. */
export function samples(wav) {
  if (wav.length < 44 || wav.toString('latin1', 0, 4) !== 'RIFF' || wav.toString('latin1', 8, 12) !== 'WAVE')
    return null;
  let format = false;
  for (let at = 12; at + 8 <= wav.length;) {
    const id = wav.toString('latin1', at, at + 4);
    const size = wav.readUInt32LE(at + 4);
    const body = at + 8;
    if (body + size > wav.length) return null;
    if (id === 'fmt ') {
      format =
        size >= 16 &&
        wav.readUInt16LE(body) === 1 &&
        wav.readUInt16LE(body + 2) === 1 &&
        wav.readUInt32LE(body + 4) === RATE &&
        wav.readUInt16LE(body + 14) === 16;
      if (!format) return null;
    }
    if (id === 'data')
      return format && size > 0 && size % 2 === 0 && size <= MAX_SECONDS * RATE * 2
        ? wav.subarray(body, body + size)
        : null;
    at = body + size + (size % 2);
  }
  return null;
}

/** A plain WAV around the samples, so whisper never parses a header that came from outside. */
export function toWav(pcm) {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(RATE * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}

const loud = (pcm) => {
  for (let i = 0; i < pcm.length; i += 2) if (Math.abs(pcm.readInt16LE(i)) > SILENT_PEAK) return true;
  return false;
};

/** Drops whisper's notes about silence and noise. */
export const clean = (text) =>
  text
    .replace(
      /\[[A-Za-z _]*\]|[([*]\s*(?:blank[ _]audio|silence|inaudible|music|noise|applause|laughter|laughs|sighs|coughs|typing|clicking)[^\])*]*[\])*]|♪/gi,
      '',
    )
    .replace(/\s+/g, ' ')
    .trim();

/** Product, vertical and ticket names from work.json, to help whisper spell them. */
export function hints(work) {
  const found = new Set(WORDS);
  const walk = (value, key) => {
    if (typeof value === 'string') {
      if ((key === 'name' || key === 'product') && value.length <= 40) found.add(value);
      for (const ticket of value.match(/\b[A-Z]{2,10}-\d+\b/g) ?? []) found.add(ticket);
    } else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) walk(v, Array.isArray(value) ? key : k);
    }
  };
  walk(work);
  let out = '';
  for (const word of found) if (out.length + word.length + 2 <= MAX_PROMPT) out += out ? `, ${word}` : word;
  return `${out}.`;
}

/**
 * How much of its 30 second window whisper looks at, in 1/50 s. A guess at words still being spoken
 * uses a short one to be quick; a finished phrase uses all of it (0).
 */
export const audioContext = (kind, bytes) =>
  kind === 'draft' ? Math.min(1500, Math.max(768, Math.ceil((bytes / (RATE * 2)) * 50) + 128)) : 0;

const same = (a, b) =>
  typeof a === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY) chunks.push(chunk); // drain the rest so the answer can be delivered
  }
  return size > MAX_BODY ? null : Buffer.concat(chunks);
}

export function createDictation({
  token,
  dir = config.data,
  env = process.env,
  bins = BINS,
  serverBins = SERVER_BINS,
  timeoutMs = 60_000,
  idleMs,
  run = execFile,
}) {
  if (!token) throw new Error('createDictation needs the per-start token');
  const model = env.JARVIS_WHISPER_MODEL || path.join(dir, MODEL);
  let busy = false;

  // Makes the private folder (refusing a git repository) and removes audio a stopped server left behind.
  const ready = (async () => {
    await createChannel({ dir }).read();
    for (const f of await fs.readdir(dir)) if (TEMP.test(f)) await fs.rm(path.join(dir, f), { force: true });
  })();
  ready.catch(() => {}); // reported on the first request

  const usable = (file, mode) =>
    fs.access(file, mode).then(
      () => true,
      () => false,
    );
  /** A model that can be read and holds something: an empty file is one that never arrived. */
  const whole = async (file) =>
    (await usable(file, constants.R_OK)) && (await fs.stat(file).then((s) => s.isFile() && s.size > 0));
  async function findBin(own = env.JARVIS_WHISPER_BIN, usual = bins) {
    for (const bin of own ? [own] : usual) if (await usable(bin, constants.X_OK)) return bin;
    return null;
  }

  /** What is missing, and the one thing to do about it. */
  const fix = (bin, live) =>
    !bin
      ? `${live ? 'whisper-server' : 'whisper-cli'} is missing. ${
          env[live ? 'JARVIS_WHISPER_SERVER_BIN' : 'JARVIS_WHISPER_BIN']
            ? `Check ${live ? 'JARVIS_WHISPER_SERVER_BIN' : 'JARVIS_WHISPER_BIN'}.`
            : 'Install whisper.cpp (on macOS: brew install whisper-cpp).'
        }`
      : env.JARVIS_WHISPER_MODEL
        ? 'the speech model is missing. Check JARVIS_WHISPER_MODEL.'
        : 'the speech model is missing. In the Jarvis folder run: npm run voice:model (one download, about 570 MB).';

  const server = createWhisperServer({ idleMs, timeoutMs });
  const language = () => env.JARVIS_WHISPER_LANG || 'en';
  const hintText = () =>
    fs
      .readFile(path.join(dir, 'work.json'), 'utf8')
      .then((t) => hints(JSON.parse(t)))
      .catch(() => hints({}));

  /** While the person is still speaking. Silence only starts the program, so the model is loaded in time. */
  async function transcribeLive(bin, pcm, kind) {
    const wav = loud(pcm) ? toWav(pcm) : null;
    const fields = wav && {
      response_format: 'json',
      audio_ctx: audioContext(kind, pcm.length),
      prompt: await hintText(),
    };
    return clean(await server.transcribe({ bin, args: ['-m', model, '-l', language()], wav, fields }));
  }

  async function transcribe(bin, pcm) {
    const file = path.join(dir, `dictate-${randomUUID()}.wav`);
    try {
      await fs.writeFile(file, toWav(pcm), { flag: 'wx', mode: 0o600 });
      const args = ['-m', model, '-f', file, '-l', language(), '-nt', '-np', '--prompt', await hintText()];
      const out = await new Promise((resolve, reject) => {
        run(bin, args, { timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024 }, (error, stdout) =>
          error ? reject(error) : resolve(String(stdout)),
        );
      });
      return clean(out);
    } finally {
      await fs.rm(file, { force: true });
    }
  }

  async function handle(req, res) {
    const send = (status, body) =>
      res
        .writeHead(status, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        })
        .end(JSON.stringify(body));
    const { host, origin } = req.headers;
    const site = req.headers['sec-fetch-site'];
    const { localPort, remoteAddress } = req.socket;
    if (
      !LOOPBACK.test(remoteAddress ?? '') ||
      !HOSTS.some((n) => host === `${n}:${localPort}`) ||
      origin !== `http://${host}` ||
      (site && site !== 'same-origin')
    ) {
      return send(403, { error: 'forbidden' });
    }
    if (req.method !== 'POST') return send(405, { error: 'POST only' });
    if (!same(req.headers['x-jarvis-token'], token)) return send(403, { error: 'bad token; reload the page' });
    if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'audio/wav')
      return send(415, { error: 'send audio/wav' });
    try {
      const body = await readBody(req);
      if (body === null) return send(413, { error: 'recording is longer than 2 minutes' });
      const pcm = samples(body);
      if (!pcm) return send(400, { error: 'send 16 kHz mono 16-bit WAV, at most 2 minutes' });
      await ready;
      const live = req.headers['x-jarvis-live'];
      const bin = live ? await findBin(env.JARVIS_WHISPER_SERVER_BIN, serverBins) : await findBin();
      if (!bin || !(await whole(model))) {
        return send(503, { error: `Voice is not set up on this computer: ${fix(bin, live)}` });
      }
      if (!live && !loud(pcm)) return send(200, { text: '' });
      if (busy) return send(429, { error: 'still transcribing the last recording' });
      busy = true;
      try {
        const text = live ? await transcribeLive(bin, pcm, live) : await transcribe(bin, pcm);
        return send(200, { text });
      } finally {
        busy = false;
      }
    } catch (e) {
      console.error('dictation failed:', e.killed ? 'timed out' : (e.code ?? e.name)); // never the message: it repeats the command
      return e.killed
        ? send(504, { error: 'transcription took too long' })
        : send(500, { error: 'transcription failed' });
    }
  }

  return { handle, ready, close: server.close };
}
