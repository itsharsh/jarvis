// The two-way channel between the console page and Jarvis: plain files in a private folder.
// It only reads and appends text. It never runs a command or calls another service.
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { config, HOSTS } from './config.mjs';

const TYPES = ['message', 'decision', 'approve', 'start', 'done', 'move', 'drop', 'review', 'close'];
/** Lines that settle an item or an old session; all are kept, however many messages followed. */
const ANSWERS = ['decision', 'approve', 'done', 'move', 'drop', 'review', 'close'];
const LINES = ['optionId', 'questionId', 'action']; // one line of plain text
const IDS = ['itemId', 'ticketKey', 'agentId', 'sessionId', 'draftId', ...LINES];
const FIELDS = ['type', ...IDS, 'text', 'anyway'];
const ID = /^[\w.:-]{1,64}$/;
const LINE = /^\P{Cc}{1,300}$/u; // an option or question written as plain text is its own id
const MAX_TEXT = 4000; // the page says so too: web/src/panels/text.ts
const MAX_REPLY = 20_000;
const MAX_BODY = 16 * 1024;
const MAX_MESSAGES = 50;
const TAIL = 2 * 1024 * 1024;

export class InputError extends Error {}
const need = (ok, message) => {
  if (!ok) throw new InputError(message);
};

/** Checks a page entry and returns only the allowed fields. */
export function validate(entry) {
  need(entry && typeof entry === 'object' && !Array.isArray(entry), 'body must be an object');
  need(
    Object.keys(entry).every((k) => FIELDS.includes(k)),
    'unknown field',
  );
  const { type, itemId, optionId, ticketKey, action, text, sessionId, anyway, draftId } = entry;
  need(TYPES.includes(type), 'unknown type');
  for (const k of IDS) {
    const rule = LINES.includes(k) ? LINE : ID;
    need(entry[k] === undefined || (typeof entry[k] === 'string' && rule.test(entry[k])), `bad ${k}`);
  }
  need(text === undefined || (typeof text === 'string' && text.length <= MAX_TEXT), 'bad text');
  const said = Boolean(text?.trim());
  if (type === 'message') need(said, 'a message needs text');
  const about = itemId || ticketKey;
  if (type === 'decision')
    need(about && (optionId || said), 'a decision needs itemId or ticketKey, and an option or text');
  // An approval always names what it allows, so it can never be mistaken for an answer.
  if (type === 'approve') need(about && action, 'an approval needs itemId or ticketKey, and the action');
  else need(action === undefined, 'only an approval names an action');
  need(draftId === undefined || type === 'approve', 'only an approval names a draft');
  if (type === 'start') need(about || said, 'start needs itemId, ticketKey or text');
  if (['done', 'move', 'drop'].includes(type)) need(itemId, `${type} needs itemId`);
  if (type === 'review' || type === 'close') need(sessionId, `${type} needs sessionId`);
  else need(sessionId === undefined, 'only review and close name a session');
  need(anyway === undefined || (type === 'close' && anyway === true), 'bad anyway');
  return Object.fromEntries(FIELDS.filter((k) => entry[k] !== undefined).map((k) => [k, entry[k]]));
}

// The folder holds private text, so it must never sit where it could be committed.
async function refuseRepo(dir) {
  let real = dir;
  let missing = '';
  for (;;) {
    try {
      real = await fs.realpath(real);
      break;
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      missing = path.join(path.basename(real), missing);
      real = path.dirname(real);
    }
  }
  for (let at = path.join(real, missing); ; at = path.dirname(at)) {
    if (await fs.lstat(path.join(at, '.git')).catch(() => null))
      throw new Error(`${dir} is inside a git repository; set JARVIS_DATA elsewhere`);
    if (at === path.dirname(at)) return;
  }
}

/** The lines of a file, or of its end only. */
async function linesOf(file, max = TAIL) {
  let fh;
  try {
    fh = await fs.open(file, 'r');
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  try {
    const { size } = await fh.stat();
    const start = Math.max(0, size - max);
    const { buffer, bytesRead } = await fh.read(Buffer.alloc(size - start), 0, undefined, start);
    const lines = buffer.toString('utf8', 0, bytesRead).split('\n');
    return start ? lines.slice(1) : lines;
  } finally {
    await fh.close();
  }
}

function parse(lines, from) {
  return lines.flatMap((line) => {
    try {
      const row = JSON.parse(line);
      return typeof row?.id === 'string' && Number.isFinite(row.at) ? [{ ...row, from }] : [];
    } catch {
      return [];
    } // blank or half written
  });
}

export function createChannel({ dir = config.data, now = Date.now, newId = randomUUID } = {}) {
  const file = (name) => path.join(dir, name);
  let ready = null;
  let items = {};
  /** Every answer ever sent, by its id: the whole file once, then what its end adds. */
  let answered = null;

  const ensure = () =>
    (ready ??= (async () => {
      await refuseRepo(dir);
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      await fs.chmod(dir, 0o700);
    })().catch((e) => {
      ready = null;
      throw e;
    }));

  async function write(name, record) {
    await ensure();
    await fs.appendFile(file(name), `${JSON.stringify(record)}\n`, { mode: 0o600 });
    await fs.chmod(file(name), 0o600);
    return record;
  }

  async function readItems() {
    try {
      const value = JSON.parse(await fs.readFile(file('items.json'), 'utf8'));
      if (value && typeof value === 'object' && !Array.isArray(value)) items = value;
      await fs.chmod(file('items.json'), 0o600);
    } catch (e) {
      if (e.code === 'ENOENT') items = {}; // otherwise caught mid-write: keep the last good copy
    }
    return items;
  }

  return {
    dir,
    async read({ since = 0 } = {}) {
      await ensure();
      const [inbox, outbox] = await Promise.all([
        linesOf(file('inbox.jsonl'), answered ? TAIL : Infinity),
        linesOf(file('outbox.jsonl')),
      ]);
      const sent = parse(inbox, 'user');
      const messages = [...sent, ...parse(outbox, 'jarvis')]
        .filter((m) => m.at > since)
        .sort((a, b) => a.at - b.at)
        .slice(-MAX_MESSAGES);
      answered ??= new Map();
      for (const m of sent) if (ANSWERS.includes(m.type)) answered.set(m.id, m);
      const answers = [...answered.values()].filter((m) => m.at > since);
      return { messages, answers, items: await readItems() };
    },
    async append(entry) {
      return write('inbox.jsonl', { id: newId(), at: now(), ...validate(entry) });
    },
    async reply({ text, replyTo, itemId }) {
      need(typeof text === 'string' && text.trim() && text.length <= MAX_REPLY, 'bad text');
      need(replyTo === undefined || ID.test(replyTo), 'bad --to');
      need(itemId === undefined || ID.test(itemId), 'bad --item');
      return write('outbox.jsonl', { id: newId(), at: now(), replyTo, itemId, text: text.trim() });
    },
    /** Files what Jarvis asks about one item, refusing what the page could not send back. */
    async ask(itemId, entry) {
      need(ID.test(itemId ?? ''), 'bad item id');
      need(entry && typeof entry === 'object' && !Array.isArray(entry), 'the entry must be a JSON object');
      const { action, draft } = entry;
      need(
        action === undefined || (typeof action === 'string' && LINE.test(action)),
        'action must be one line, up to 300 characters',
      );
      need(draft === undefined || typeof draft === 'string', 'draft must be text');
      need(
        !draft || draft.trim().length <= MAX_TEXT,
        `the draft has ${draft?.trim().length} characters; an approval can carry ${MAX_TEXT} at most, so shorten it`,
      );
      await ensure();
      const raw = await fs.readFile(file('items.json'), 'utf8').catch((e) => {
        if (e.code === 'ENOENT') return '{}';
        throw e;
      });
      const fresh = file(`items.${process.pid}.tmp`);
      await fs.writeFile(fresh, JSON.stringify({ ...JSON.parse(raw), [itemId]: entry }, null, 2), { mode: 0o600 });
      await fs.rename(fresh, file('items.json'));
      return { id: itemId };
    },
  };
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY) chunks.push(chunk); // drain the rest so the reply can be delivered
  }
  return size > MAX_BODY ? null : Buffer.concat(chunks).toString('utf8');
}

const same = (a, b) =>
  typeof a === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export const reply = (res, status, body) =>
  res
    .writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    })
    .end(JSON.stringify(body));

/** Why a request to change something is refused, as [status, body]: only this page may ask, with the token it was given. */
export function guard(req, token) {
  const { host, origin } = req.headers;
  const site = req.headers['sec-fetch-site'];
  if (
    !HOSTS.some((n) => host === `${n}:${req.socket.localPort}`) ||
    origin !== `http://${host}` ||
    (site && site !== 'same-origin')
  )
    return [403, { error: 'forbidden' }];
  if (req.method !== 'POST') return [405, { error: 'POST only' }];
  if (!same(req.headers['x-jarvis-token'], token)) return [403, { error: 'bad token; reload the page' }];
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return [415, { error: 'send application/json' }];
  return null;
}

/** Handler for POST /inbox, the only endpoint that saves anything. */
export function createInbox({
  channel,
  isAgent = () => false,
  refuse = () => undefined, // says why an entry cannot be taken now
  token = randomBytes(32).toString('hex'),
  max = 30,
  windowMs = 60_000,
  now = Date.now,
}) {
  let recent = [];
  let turn = Promise.resolve(); // one entry at a time, so that each is checked against the one before

  async function handle(req, res) {
    const send = (status, body) => reply(res, status, body);
    const refused = guard(req, token);
    if (refused) return send(...refused);
    recent = recent.filter((at) => now() - at < windowMs);
    if (recent.length >= max) return send(429, { error: 'too many messages; wait a minute' });
    recent.push(now());
    try {
      const body = await readBody(req);
      if (body === null) return send(413, { error: 'too large' });
      let entry;
      try {
        entry = JSON.parse(body);
      } catch {
        return send(400, { error: 'not JSON' });
      }
      if (entry?.agentId !== undefined && !isAgent(entry.agentId))
        return send(400, { error: 'that agent is no longer shown' });
      const checked = validate(entry);
      const saved = turn.then(async () => {
        const why = await refuse(checked);
        return why ? [409, { error: why }] : [201, { record: await channel.append(checked) }];
      });
      turn = saved.catch(() => {});
      return send(...(await saved));
    } catch (e) {
      if (e instanceof InputError) return send(400, { error: e.message });
      console.error('inbox write failed:', e.code ?? e.message);
      return send(500, { error: 'could not save' });
    }
  }

  return { token, handle };
}

// node channel.mjs reply [--item ID] [--to ID]   (text on stdin)
// node channel.mjs ask ID                        (the item's entry in items.json, as JSON on stdin)
export async function cli(args, input, channel = createChannel()) {
  const [command, ...rest] = args;
  const usage = 'usage: node channel.mjs reply [--item ID] [--to ID] | ask ID';
  need(command === 'ask' ? rest.length === 1 : command === 'reply' && rest.length % 2 === 0, usage);
  const options = {};
  for (let i = 0; command === 'reply' && i < rest.length; i += 2) {
    const key = { '--item': 'itemId', '--to': 'replyTo' }[rest[i]];
    need(key, `unknown option ${rest[i]}`);
    options[key] = rest[i + 1];
  }
  const chunks = [];
  for await (const chunk of input) chunks.push(Buffer.from(chunk));
  const text = Buffer.concat(chunks).toString('utf8');
  if (command === 'reply') return channel.reply({ ...options, text });
  let entry;
  try {
    entry = JSON.parse(text);
  } catch {
    throw new InputError('the entry is not JSON');
  }
  return channel.ask(rest[0], entry);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await cli(process.argv.slice(2), process.stdin).then(
    (r) => console.log(r.id),
    (e) => {
      console.error(e.message);
      process.exitCode = 1;
    },
  );
}
