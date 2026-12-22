// Keeps whisper-server, with its model loaded, only while someone is dictating with "Write as I speak".
// It listens on a Unix socket in a private folder: there is no port, so no web page can reach it.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

// Runs the program and stops it when the pipe from this process closes, however this process ended.
const WATCH = `d=$1; shift
"$@" </dev/null >/dev/null 2>&1 & p=$!
exec 3<&0
{ read -r _ <&3; kill "$p"; sleep 2; kill -9 "$p"; } >/dev/null 2>&1 & r=$!
wait "$p"
kill "$r" 2>/dev/null
rm -rf "$d"`;

function call(socketPath, { method = 'GET', url = '/', headers, body, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ socketPath, method, path: url, headers, timeout: timeoutMs }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve([res.statusCode, Buffer.concat(chunks).toString()]));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('timed out'), { killed: true })));
    req.on('error', reject);
    req.end(body);
  });
}

/** A multipart/form-data body with one WAV file and plain fields. */
export function form(wav, fields, boundary = `jarvis${Date.now().toString(36)}`) {
  const part = (head, data) => [`--${boundary}\r\nContent-Disposition: form-data; ${head}\r\n\r\n`, data, '\r\n'];
  const parts = [
    ...part('name="file"; filename="a.wav"\r\nContent-Type: audio/wav', wav),
    ...Object.entries(fields).flatMap(([name, value]) => part(`name="${name}"`, String(value))),
    `--${boundary}--\r\n`,
  ];
  const body = Buffer.concat(parts.map((p) => Buffer.from(p)));
  return {
    body,
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, 'content-length': body.length },
  };
}

export function createWhisperServer({ idleMs = 10_000, startMs = 20_000, timeoutMs = 60_000 } = {}) {
  let running = null; // { child, socket, ended }
  let starting = null;
  let idle;

  function stop() {
    clearTimeout(idle);
    running?.child.stdin.end();
    running = null;
  }

  async function start(bin, args) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-')); // 0700, and short enough for a socket path
    const socket = path.join(dir, 'w.sock');
    const child = spawn('/bin/sh', ['-c', WATCH, 'sh', dir, bin, ...args, '--host', socket], {
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    child.stdin.on('error', () => {});
    let gone = false;
    const ended = new Promise((resolve) => child.on('close', resolve).on('error', resolve)).then(() => (gone = true));
    for (const until = Date.now() + startMs; !gone && Date.now() < until;) {
      const [status] = await call(socket, { timeoutMs: 500 }).catch(() => [0]);
      if (status === 200) return { child, socket, ended };
      await new Promise((r) => setTimeout(r, 50));
    }
    child.stdin.end();
    throw Object.assign(new Error('whisper-server did not start'), { code: 'NOSTART' });
  }

  async function ensure(bin, args) {
    if (running) return running;
    starting ??= start(bin, args).finally(() => (starting = null));
    const mine = await starting;
    running = mine;
    void mine.ended.then(() => {
      if (running === mine) running = null;
    });
    return mine;
  }

  return {
    /** Starts the program if needed and, given audio, returns what it heard. */
    async transcribe({ bin, args, wav, fields }) {
      clearTimeout(idle);
      try {
        const { socket } = await ensure(bin, args);
        if (!wav) return '';
        const [status, text] = await call(socket, {
          method: 'POST',
          url: '/inference',
          timeoutMs,
          ...form(wav, fields),
        });
        const said = status === 200 ? JSON.parse(text).text : undefined;
        if (typeof said !== 'string') throw Object.assign(new Error('bad answer'), { code: 'BADANSWER' });
        return said;
      } catch (e) {
        stop(); // a fresh one next time
        throw e;
      } finally {
        clearTimeout(idle);
        idle = setTimeout(stop, idleMs);
        idle.unref();
      }
    },
    /** Stops it now and resolves when it is gone. */
    async close() {
      await starting?.catch(() => {});
      const mine = running;
      stop();
      await mine?.ended;
    },
  };
}
