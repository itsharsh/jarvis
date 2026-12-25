// Jarvis console: live view of Claude Code work sessions, and the box that passes your words to Jarvis. Loopback only.
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { assemble } from './assemble.mjs';
import { createChannel, createInbox } from './channel.mjs';
import { config, HOSTS } from './config.mjs';
import { createDemo } from './demo.mjs';
import { parseBoard, parseFollowups, parseSessions, parseWork } from './data.mjs';
import { createDictation } from './dictate.mjs';
import { createRefresh } from './refresh.mjs';
import { createScanner } from './scan.mjs';
import { approves, refuseAnswer, refusePublish } from './snapshot.mjs';
import { installed, voiceFile } from './voice-natural.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm', // the voice detector and the natural voice: their runtime and models
  '.mjs': 'text/javascript',
  '.onnx': 'application/octet-stream',
  '.bin': 'application/octet-stream',
  '.json': 'application/json',
};
/** A second start for the same thing this soon is a double click, not a new request. */
const START_AGAIN_MS = 60_000;
const FILE = /^\/(assets\/[\w-][\w.-]*|mic-worklet\.js|icon\.svg|favicon\.ico|apple-touch-icon\.png)?$/; // everything the build puts out, nothing else
const VOICE = '/voice/kokoro/';
const LOCKED = "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const headers = (csp) => ({
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'same-origin',
  // Keeps the page apart from other sites. Browsers give WebAssembly more than one core only then,
  // and on one core the natural voice is slower than speech.
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-embedder-policy': 'require-corp',
  'content-security-policy': `default-src 'none'; ${csp}; ${LOCKED}`,
});
// 'wasm-unsafe-eval' lets the page compile WebAssembly, which the voice detector and the natural voice
// are, and nothing more: a script still has to be a file from this server, and eval, inline and blob: scripts
// stay refused.
const HEADERS = headers(
  "script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'",
);
// Vite's hot reload injects inline scripts and styles. Only used by `npm run dev`.
const DEV_HEADERS = headers(
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self'; connect-src 'self'",
);

// Refusing unknown hosts and other sites stops a web page from reading this through the browser.
export function allowed(h, port) {
  if (!HOSTS.some((n) => h.host === `${n}:${port}`)) return false;
  if (h.origin && h.origin !== `http://${h.host}`) return false;
  const site = h['sec-fetch-site'];
  return !site || site === 'same-origin' || site === 'none' || h['sec-fetch-mode'] === 'navigate';
}

export function createConsole({
  scan,
  roots,
  places = [], // the folders set as background
  channel,
  dictate = null,
  natural = null, // the natural voice: { ready, open }
  refresh: refreshing = null, // { command, everyMinutes } from the settings file
  vite = null,
  readTracker = async () => '',
  readData = async () => null,
  distDir = path.join(HERE, 'web/dist'),
  silentMs = 5 * 60_000,
  tickMs = 500,
  now = Date.now,
}) {
  const clients = new Set();
  const files = {}; // last good copy of each optional data file
  const unread = new Map(); // the text of one that did not parse last time
  const broken = new Set(); // optional files that cannot be read
  let agents = new Set(); // the ones on the page now
  let last = null;
  let sent = null;
  let scanning = false;
  let shown = null; // the snapshot on the page now
  let shownAt = 0; // when its reading began: a line stored later is not in it
  const inbox = createInbox({ channel, isAgent: (id) => agents.has(id), refuse });
  const dictation = dictate?.(inbox.token);
  const refresh =
    refreshing &&
    createRefresh({
      ...refreshing,
      token: inbox.token,
      now,
      copiedAt: async () => (await dataFile('board.json', parseBoard))?.at ?? 0,
    });

  /** Work is not started over a limit, and an approval counts once, and only for what Jarvis is asking now. */
  async function refuse(entry) {
    const { type, itemId, ticketKey, action, draftId } = entry;
    if (type === 'review' || type === 'close') return refuseSession(entry);
    if (type === 'move' || type === 'drop' || type === 'decision') {
      const acted = shown?.closing?.some((s) => s.items.some((i) => i.itemId === itemId && i.decision?.result));
      if (acted) return 'this answer has already been acted on';
    }
    if (type === 'decision') {
      const { items, answers } = await channel.read();
      const settling = shown?.closing?.some((s) => !s.closed && s.items.some((i) => i.itemId === itemId));
      if (entry.maybe && settling) return 'settle this in its session';
      return refuseAnswer(items, entry, answers);
    }
    if (type !== 'start' && type !== 'approve') return undefined;
    if (!shown) return 'still reading; try again in a moment';
    if (type === 'start') return refuseStart(entry);
    if (entry.target) {
      // Read now, not from the last snapshot: the text may just have changed.
      const { items, answers } = await channel.read();
      return refusePublish(items, answers, entry);
    }
    const id = itemId ?? ticketKey;
    const asked = shown.prepared.find((p) => p.itemId === id);
    if (asked?.action !== action) return 'this is no longer what Jarvis asks to do; check it again';
    if (draftId && draftId !== asked.draftId) return 'Jarvis has changed this text; check it again';
    if (entry.questionId || entry.rev) {
      // Read now, not from the last snapshot: the question may just have changed.
      const { items } = await channel.read();
      const stale = refuseAnswer(items, { itemId, ticketKey, questionId: entry.questionId, rev: entry.rev });
      if (stale) return stale;
    }
    const text = entry.text?.trim() ?? '';
    if (asked.draft && !text) return 'the text to approve is missing';
    const { answers } = await channel.read();
    const given = answers.some((a) => approves(a, id, action) && (a.text?.trim() ?? '') === text);
    return given ? 'you have already approved this' : undefined;
  }

  async function refuseStart({ itemId, ticketKey, agentId, text }) {
    const ids = [itemId, ticketKey].filter(Boolean);
    const about = shown.nodes.filter((n) => ids.includes(n.itemId) || ids.includes(n.ticketKey));
    const blocked = about.map((n) => n.meta?.blocked ?? n.meta?.ticketBlocked).find(Boolean) ?? shown.spend.blocked;
    if (blocked) return blocked;
    const { messages } = await channel.read({ since: now() - START_AGAIN_MS });
    const again = messages.some(
      (m) =>
        m.type === 'start' &&
        m.itemId === itemId &&
        m.ticketKey === ticketKey &&
        m.agentId === agentId &&
        m.text === text,
    );
    return again ? 'you asked to start this less than a minute ago' : undefined;
  }

  /** A session closes only after its check, and past a failed one only when told to. */
  async function refuseSession({ type, sessionId, anyway }) {
    if (!shown) return 'still reading; try again in a moment';
    const session = shown.closing?.find((s) => s.id === sessionId);
    if (!session || session.closed) return 'this session is no longer on the list';
    const { answers } = await channel.read();
    if (answers.some((a) => a.type === type && a.sessionId === sessionId && a.at >= shownAt))
      return 'this was already sent';
    if (type === 'review') return session.review ? undefined : 'no check is needed now';
    if (session.state !== 'ready') return 'the check has not finished yet';
    return session.check.ok || anyway ? undefined : 'tick “close anyway” first';
  }

  // null when the file is absent; the last good copy when it is caught half-written.
  async function dataFile(name, parse) {
    const raw = await readData(name);
    const value = raw === null ? null : parse(raw);
    const failed = raw !== null && !value;
    // Named once the same text failed twice: a write under way is over by then.
    if (failed && unread.get(name) === raw) broken.add(name);
    else if (!failed) broken.delete(name);
    if (failed) unread.set(name, raw);
    else unread.delete(name);
    files[name] = failed ? (files[name] ?? null) : value;
    return files[name];
  }

  async function snapshot() {
    const [{ sessions, problems, spend, lastIn }, tracker, board, work, sessionList, followups, talk] =
      await Promise.all([
        scan(),
        readTracker(),
        dataFile('board.json', parseBoard),
        dataFile('work.json', parseWork),
        dataFile('sessions.json', parseSessions),
        dataFile('followups.json', parseFollowups),
        channel.read().catch((e) => {
          console.error('messages unreadable:', e.code ?? e.message);
          return null;
        }),
      ]);
    return assemble({
      sessions,
      spend,
      lastIn,
      tracker,
      board,
      work,
      sessionList,
      followups,
      talk,
      roots,
      places,
      silentMs,
      hubName: config.name,
      refresh: refresh?.state(),
      now,
      problems: [
        ...problems,
        ...(broken.has('followups.json') ? ['followups.json'] : []),
        ...(talk ? [] : ['messages with Jarvis']),
      ],
    });
  }

  async function tick() {
    if (scanning || !clients.size) return;
    scanning = true;
    const from = now();
    try {
      const { at, ...rest } = await snapshot();
      agents = new Set(
        rest.nodes.flatMap((n) => [n.agentId, ...(n.finished ?? []).map((f) => f.agentId)]).filter(Boolean),
      );
      shown = rest;
      shownAt = from;
      const body = JSON.stringify(rest);
      if (body !== sent) {
        // the time alone is not news
        sent = body;
        last = JSON.stringify({ at, ...rest });
        for (const res of clients) res.write(`data: ${last}\n\n`);
      }
    } catch (e) {
      console.error('scan failed:', e.message);
    } finally {
      scanning = false;
    }
  }

  /** Only names on the voice's own list are opened, so nothing else in the data folder can be asked for. */
  async function sendVoice(name, res) {
    const found = await natural?.open(name);
    if (!found) return res.writeHead(404, HEADERS).end();
    try {
      if (res.destroyed) return; // the page went away while the file was opened
      res.writeHead(200, { ...HEADERS, 'content-type': TYPES[path.extname(name)], 'content-length': found.bytes });
      await pipeline(found.handle.createReadStream(), res).catch(() => {}); // it went away half way
    } finally {
      await found.handle.close(); // does nothing when the stream has closed it
    }
  }

  async function handle(req, res) {
    const url = req.url.split('?')[0];
    if (url === '/inbox') {
      await inbox.handle(req, res);
      return tick();
    }
    if (url === '/refresh' && refresh) {
      await refresh.handle(req, res);
      return tick();
    }
    if (url === '/dictate' && dictation) return dictation.handle(req, res);
    if (!allowed(req.headers, req.socket.localPort)) return res.writeHead(403).end();
    if (req.method !== 'GET') return res.writeHead(405).end();
    if (url === '/events') {
      res.writeHead(200, { ...HEADERS, 'content-type': 'text/event-stream' });
      res.write(`retry: 500\nevent: token\ndata: ${inbox.token}\n\n${last ? `data: ${last}\n\n` : ''}`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return tick();
    }
    if (url === '/voice' && natural) {
      const ready = await natural.ready();
      return res.writeHead(200, { ...HEADERS, 'content-type': TYPES['.json'] }).end(JSON.stringify({ natural: ready }));
    }
    if (url.startsWith(VOICE)) return sendVoice(url.slice(VOICE.length), res);
    if (vite) {
      for (const [k, v] of Object.entries(DEV_HEADERS)) res.setHeader(k, v);
      return vite.middlewares(req, res, () => res.writeHead(404).end());
    }
    const file = url.match(FILE);
    const body = file && (await fs.readFile(path.join(distDir, file[1] ?? 'index.html')).catch(() => null));
    const type = TYPES[path.extname(file?.[1] ?? 'index.html')];
    if (body)
      return res
        .writeHead(200, {
          ...HEADERS,
          'content-type': /^(image\/(png|x-icon)|application\/.*)$/.test(type) ? type : `${type}; charset=utf-8`,
        })
        .end(body);
    return res.writeHead(404, HEADERS).end(url === '/' ? 'The page is not built yet. Run: npm run build' : '');
  }

  const respond = (req, res) =>
    handle(req, res).catch((e) => {
      console.error('request failed:', e.message);
      if (res.headersSent) res.end();
      else res.writeHead(500).end();
    });

  const timer = setInterval(tick, tickMs);
  refresh?.start().catch((e) => console.error('board refresh not scheduled:', e.message));
  return {
    handle: respond,
    stop() {
      clearInterval(timer);
      refresh?.stop();
    },
  };
}

async function startVite(server) {
  const [{ createServer }, { default: config }] = await Promise.all([import('vite'), import('./web/vite.config.mjs')]);
  return createServer({
    ...config,
    appType: 'spa',
    server: { middlewareMode: true, hmr: { server }, fs: { allow: [HERE] } },
  });
}

/** Where the console gets its data on this computer: the owner's files and Claude Code's own. */
function ownData() {
  const home = os.homedir();
  const { roots, tracker, data: dir } = config;
  return {
    roots,
    places: config.background,
    refresh: config.refresh,
    silentMs: (Number(process.env.JARVIS_SILENT_MINUTES) || 5) * 60_000,
    channel: createChannel({ dir }),
    dictate: (token) => createDictation({ token, dir }),
    natural: { ready: () => installed(dir), open: (name) => voiceFile(dir, name) },
    scan: createScanner({
      claudeDir: process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'),
      roots,
      toolRepos: config.toolRepos,
      background: config.background,
    }),
    readTracker: () => (tracker ? fs.readFile(tracker, 'utf8').catch(() => '') : ''),
    readData: (name) => fs.readFile(path.join(dir, name), 'utf8').catch(() => null),
  };
}

async function main() {
  const { port, demo } = config;
  const v4 = http.createServer();
  const v6 = http.createServer();
  v6.on('upgrade', (...args) => v4.emit('upgrade', ...args)); // hot reload listens on the first server only
  const source = demo ? createDemo() : ownData();
  const { handle, stop } = createConsole({
    ...source,
    vite: process.argv.includes('--dev') ? await startVite(v4) : null,
  });
  // A refresh under way must not outlive the console.
  process.on('exit', stop);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(0));
  for (const [server, host] of [
    [v4, '127.0.0.1'],
    [v6, '::1'],
  ]) {
    server
      .on('request', handle)
      .on('error', (e) => {
        if (host === '::1' && e.code !== 'EADDRINUSE') return console.error(`IPv6 loopback unavailable (${e.code})`);
        console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use. Set JARVIS_PORT.` : e.message);
        process.exit(1);
      })
      .listen(port, host);
  }
  if (!source.roots.length) console.warn('No folders to watch. Set "roots" in jarvis.config.json.');
  console.log(`${config.name}${demo ? ' (demo, made-up data)' : ''}: http://${config.host}:${port}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
