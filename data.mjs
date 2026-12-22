// Pure: reads the private data files, keeping only the fields the page shows.
const TEXT = ['id', 'title', 'ask', 'who', 'where', 'prio', 'next', 'kind'];
const text = (v) => (v == null ? '' : String(v));
const link = (v) => (/^https:\/\//.test(v) ? v : '');
const list = (v) => (Array.isArray(v) ? v.filter(Boolean) : []);
const json = (raw) => {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

/** One plain line, cut at `max` characters. */
function oneLine(v, max = 90) {
  const line = text(v)
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

// Both return null when the file can't be read (missing, or caught half-written).
export function parseBoard(raw) {
  const board = json(raw);
  if (!Array.isArray(board?.items)) return null;
  const items = list(board.items)
    .filter((i) => i.id && i.title)
    .map((i) => ({
      ...Object.fromEntries(TEXT.map((k) => [k, text(i[k])])),
      mins: Number(i.mins) || 0,
      quick: i.quick === true,
      rank: Number.isInteger(i.rank) && i.rank > 0 ? i.rank : undefined,
      due: /^\d{4}-\d{2}-\d{2}$/.test(i.due) ? i.due : undefined,
      ticket: /^[A-Z]{2,8}-\d+$/.test(i.ticket) ? i.ticket : undefined,
      why: oneLine(i.why || i.ask || i.next),
    }));
  return { at: Number(board.at) || Date.parse(board.at) || 0, items };
}

export function parseWork(raw) {
  const work = json(raw);
  if (!Array.isArray(work?.products)) return null;
  const products = list(work.products).map((p) => ({
    name: text(p.name),
    verticals: list(p.verticals).map((v) => ({
      name: text(v.name),
      match: list(v.match).map(String),
      items: list(v.items).map(String),
      tickets: list(v.tickets).map((t) => ({
        key: text(t.key),
        title: text(t.title),
        status: text(t.status),
        inSprint: typeof t.inSprint === 'boolean' ? t.inSprint : undefined,
        statusCategory: text(t.statusCategory) || undefined,
        url: link(t.url),
        items: list(t.items).map(String),
        repos: list(t.repos).map((r) => ({
          name: text(r.name),
          url: link(r.url),
          mr: text(r.mr),
          mrStatus: text(r.mrStatus),
        })),
      })),
    })),
  }));
  // When the tickets were last checked, if the file says.
  products.at = Number(work.at) || Date.parse(work.at) || 0;
  return products;
}

const FOLLOWUPS = ['approval', 'reply', 'review', 'other'];
/** A time in ms or as a date, else 0: one far out of range could not be written out again. */
const time = (v) => {
  const ms = Number(v) || Date.parse(v);
  return ms > 0 && ms < 1e13 ? ms : 0;
};

export function parseFollowups(raw) {
  const file = json(raw);
  if (!Array.isArray(file?.items)) return null;
  const seen = new Set();
  const items = list(file.items).flatMap((i) => {
    const id = text(i.id);
    const title = oneLine(i.title);
    // The id goes back to the inbox, so it has to be one the inbox takes.
    if (!/^[\w.:-]{1,64}$/.test(id) || !title || seen.has(id)) return [];
    seen.add(id);
    return {
      id,
      title,
      type: FOLLOWUPS.includes(i.kind) ? i.kind : 'other',
      waitingFor: oneLine(i.waitingFor),
      since: time(i.since),
      url: link(i.url),
      ticket: /^[A-Z]{2,8}-\d+$/.test(i.ticket) ? i.ticket : undefined,
      about: text(i.about).trim(),
      nudge: text(i.nudge).trim(),
      done: i.done === true,
    };
  });
  items.at = time(file.at);
  return items;
}

const lines = (v) =>
  list(v)
    .map((line) => oneLine(line, 300))
    .filter(Boolean);
/** The check for uncommitted or unpushed work; only a plain `true` counts as passed. */
const checked = (c) =>
  c && typeof c === 'object'
    ? { at: Number(c.at) || Date.parse(c.at) || 0, ok: c.ok === true, notes: lines(c.notes) }
    : undefined;

export function parseSessions(raw) {
  const sessions = json(raw);
  if (!sessions || typeof sessions !== 'object' || Array.isArray(sessions)) return null;
  return Object.entries(sessions)
    .filter(([id, s]) => /^[\w.-]{1,32}$/.test(id) && s && typeof s === 'object')
    .map(([id, s]) => ({
      id,
      title: oneLine(s.title) || `Session ${id}`,
      state: text(s.state),
      itemIds: [...new Set(list(s.itemIds).map(String))],
      decided: s.decided && typeof s.decided === 'object' ? s.decided : {},
      summary: lines(s.summary),
      check: checked(s.check),
    }));
}
