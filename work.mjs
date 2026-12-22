// Pure: hangs everything off the hub as product > vertical > ticket > repository > agents and shells.
import { config } from './config.mjs';
import { CARRIED } from './pending.mjs';

export const UNSORTED = 'Not sorted';
const TICKET = /\b[A-Z][A-Z0-9]{1,9}-\d+\b/g;
const OVER = /^(done|closed|resolved|cancell?ed)\b/i;
const LATER = /^(backlog|to do)$/i;
const RECORD = /^approved$/i; // only waits to be closed, though a tracker may count it as in progress

/** The map shows tickets in progress or in the current sprint; the others are only listed. */
export function isShown({ status, inSprint, statusCategory }) {
  if (statusCategory === 'done' || OVER.test(status) || RECORD.test(status)) return false;
  if (inSprint === undefined && !statusCategory) return !LATER.test(status);
  return Boolean(inSprint) || statusCategory === 'inprogress';
}

// Whole words only: "A1" is not in "A14", "A1.2" or "xA1".
export const names = (title, word) =>
  new RegExp(`(?<![\\w.-])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-]|\\.\\d)`, 'i').test(title);

const LONG = 70;

// A title that fits a card: the text itself, else its opening clause, else as many whole words as fit.
export function shortTitle(text) {
  const all = text.trim().replace(/\s+/g, ' ');
  if (all.length <= LONG) return all;
  for (const stop of [/[.;:](?= )| (?=\(|— |– |- )/g, /,(?= )/g]) {
    const end = [...all.matchAll(stop)]
      .map((m) => m.index)
      .filter((i) => i >= 20 && i <= LONG)
      .at(-1);
    if (end) return all.slice(0, end);
  }
  const cut = all.slice(0, LONG);
  return `${cut.includes(' ') ? cut.slice(0, cut.lastIndexOf(' ')) : cut.slice(0, -1)}…`;
}

// The card gets a short title; words it had to drop stay readable in the panel.
function titled(item) {
  const full = [item.title, item.ask, item.next].find((t) => t && t !== item.id) ?? 'Untitled item';
  const title = shortTitle(full);
  const kept = title === full.trim() || item.ask?.includes(full);
  return { ...item, title, ask: kept ? item.ask : [full, item.ask].filter(Boolean).join('\n') };
}

export function arrange({
  nodes,
  groups = [],
  closed = [],
  board = null,
  work = null,
  answered = new Set(),
  followups = [],
}) {
  const all = new Map();
  const kids = new Map();
  const add = (n) => {
    all.set(n.id, n);
    kids.set(n.parent, [...(kids.get(n.parent) ?? []), n]);
    return n.id;
  };
  const of = (id) => kids.get(id) ?? [];
  const under = (id) => of(id).flatMap((n) => [n, ...under(n.id)]);

  const jarvis = nodes
    .filter((n) => n.kind === 'session' && n.title === config.name)
    .sort((a, b) => b.startedAt - a.startedAt)[0];
  add({ status: 'off', ...jarvis, id: 'hub', parent: null, kind: 'hub', title: config.name });

  // One entry per item, whether the tracker, the board or both list it.
  const items = new Map();
  for (const g of groups) {
    for (const { id, text } of g.items)
      items.set(id || text, {
        id,
        title: text,
        ask: '',
        who: '',
        where: '',
        prio: '',
        next: '',
        mins: 0,
        quick: false,
        needsYou: g.title === CARRIED,
        job: g.title,
      });
  }
  for (const b of board?.items ?? [])
    items.set(b.id, {
      job: '',
      ...items.get(b.id),
      ...b,
      onBoard: true,
      needsYou: b.quick || (items.get(b.id)?.needsYou ?? false),
    });
  // What the user has answered waits on Jarvis, not on them.
  for (const [k, i] of items) if (answered.has(i.id)) items.set(k, { ...i, needsYou: false });
  // Alerts asking the same thing, spacing aside, are told apart from the rest.
  const alerts = [...items.values()].filter((i) => i.kind === 'alert' && i.ask?.trim());
  const same = Object.groupBy(alerts, (i) => i.ask.replace(/\s+/g, ''));
  Object.values(same)
    .filter((group) => group.length > 1)
    .forEach((group, n) => {
      for (const i of group) i.alike = `alert-${n + 1}`;
    });
  for (const [k, i] of items) items.set(k, titled(i));
  const order = (a, b) => (a.prio || '~').localeCompare(b.prio || '~') || a.mins - b.mins;
  const itemNode = (i, id, parent) => ({
    ...i,
    id,
    parent,
    itemId: i.id,
    kind: 'item',
    status: i.needsYou ? 'idle' : 'todo',
    note: [i.needsYou && 'needs you', i.mins && `${i.mins} min`].filter(Boolean).join(' · '),
  });
  const placed = new Set();
  const place = (keys, parent) => {
    const fresh = [...new Set(keys)].filter((k) => items.has(k) && !placed.has(k));
    for (const k of fresh) placed.add(k);
    for (const i of fresh.map((k) => items.get(k)).sort(order)) add(itemNode(i, `i:${i.id || i.title}`, parent));
  };

  // Board items hang on two branches of the hub and nowhere else, with nothing below them.
  const onBoard = [...items].filter(([, i]) => i.onBoard);
  const quick = onBoard.filter(([, i]) => i.quick).sort(([, a], [, b]) => a.mins - b.mins || order(a, b));
  const mins = quick.reduce((sum, [, i]) => sum + i.mins, 0);
  add({ id: 'quick', parent: 'hub', kind: 'product', title: 'Quick unblocks', status: 'todo', mins });
  for (const [k, i] of quick) {
    placed.add(k);
    add({ ...itemNode(i, `i:${k}`, 'quick'), note: i.mins ? `${i.mins} min` : '' });
  }
  if (onBoard.length > quick.length) {
    const rest = onBoard.map(([k]) => k);
    place(rest, add({ id: 'board', parent: 'hub', kind: 'product', title: 'Action board' }));
  }

  // What the owner waits on others for: one branch, nothing below its items, and none of it needs them.
  if (followups.length) {
    const count = followups.length;
    add({ id: 'followups', parent: 'hub', kind: 'followups', title: 'Follow-ups', count, note: `${count} open` });
    for (const f of followups) {
      const why = [f.waitingFor, f.age].filter(Boolean).join(' · ');
      const note = [why, f.remind && 'reminder due'].filter(Boolean).join(' · ');
      add({ ...f, id: `f:${f.id}`, parent: 'followups', kind: 'followup', itemId: f.id, why, note });
    }
  }

  /** Board items that name this ticket themselves. */
  const about = (key) => [...items].filter(([, i]) => i.ticket === key).map(([k]) => k);
  const tickets = new Map(); // key -> node id
  const later = []; // items of hidden tickets wait until every shown ticket took its own
  const repos = []; // { name, key, id }
  const words = []; // { id, match }
  const gone = new Set(closed);
  const hidden = [];
  const homes = new Map(); // item or hidden ticket -> the node its agents go to when it cannot hold them
  for (const p of work ?? []) {
    const pid = add({ id: `p:${p.name}`, parent: 'hub', kind: 'product', title: p.name });
    for (const v of p.verticals) {
      // A vertical named like its product is the product itself, so a project's tickets hang right on it.
      const vid =
        v.name === p.name ? pid : add({ id: `v:${p.name}/${v.name}`, parent: pid, kind: 'vertical', title: v.name });
      words.push({ id: vid, match: v.match });
      for (const t of v.tickets) {
        if (tickets.has(t.key) || homes.has(t.key)) continue;
        if (!isShown(t)) {
          gone.add(t.key);
          hidden.push({ key: t.key, title: t.title || t.key, status: t.status, url: t.url });
          for (const id of [t.key, ...t.items]) homes.set(id, homes.get(id) ?? vid);
          continue;
        }
        const tid = add({
          id: `t:${t.key}`,
          parent: vid,
          kind: 'ticket',
          title: `${t.key} ${t.title}`,
          name: t.title || t.key,
          itemId: t.key,
          note: t.status,
          url: t.url,
          related: [...new Set([...t.items, ...about(t.key)])]
            .filter((i) => items.get(i)?.onBoard)
            .map((i) => `i:${i}`),
        });
        tickets.set(t.key, tid);
        for (const i of t.items) homes.set(i, tid);
        place(t.items, tid);
        for (const r of t.repos) {
          const name = r.name.split('/').at(-1);
          const id = `r:${t.key}/${r.name}`;
          if (all.has(id)) continue;
          add({
            ...r,
            id,
            parent: tid,
            kind: 'repo',
            title: name,
            status: 'todo',
            note: [r.mr && !r.mr.startsWith('http') && r.mr, r.mrStatus].filter(Boolean).join(' '),
          });
          repos.push({ name, key: t.key, id });
        }
      }
      for (const i of v.items) homes.set(i, homes.get(i) ?? vid);
      later.push([[...v.tickets.flatMap((t) => t.items), ...v.items], vid]);
    }
  }
  for (const [keys, vid] of later) place(keys, vid);
  const rest = [...items.keys()].filter((k) => !placed.has(k));
  const section = (k) => (work ? '' : items.get(k).job) || UNSORTED;
  for (const [title, keys] of Object.entries(Object.groupBy(rest, section)))
    place(keys, add({ id: `p:${title}`, parent: 'hub', kind: 'product', title }));

  // The product each item belongs to, wherever its card hangs.
  for (const n of all.values()) {
    if (n.kind !== 'item') continue;
    let at = all.get(homes.get(n.itemId) ?? homes.get(items.get(n.itemId)?.ticket) ?? n.parent);
    while (at && at.parent !== 'hub') at = all.get(at.parent);
    if (at?.kind === 'product' && at.id !== 'board') n.home = at.title;
  }

  // Where work belongs: the ticket or item its title names, else its repository's folder, else a vertical's words.
  const ids = [...items.values()].filter((i) => i.id);
  const prefixes = new Set(ids.map((i) => i.id.match(/^[A-Z]+(?=\d)/)?.[0]).filter(Boolean));
  function named(n) {
    const key = (n.title.match(TICKET) ?? []).find((k) => tickets.has(k));
    if (key) return repos.find((r) => r.key === key && r.name === n.repo)?.id ?? tickets.get(key);
    const item = ids.find((i) => names(n.title, i.id));
    return item && (item.onBoard ? homes.get(item.id) : `i:${item.id}`);
  }
  const guessed = (n) =>
    homes.get([...homes.keys()].find((id) => gone.has(id) && names(n.title, id))) ??
    repos.find((r) => r.name === n.repo)?.id ??
    words.find((w) => w.match.some((m) => names(n.title, m)))?.id;
  // Finished work leaves with the item or ticket it names. The board drops closed items, so an unknown id of the same style counts too.
  const isClosed = (n) =>
    [...gone].some((id) => names(n.title, id)) ||
    (n.title.match(/(?<![\w.-])[A-Z]+\d+(?:\.\d+)?(?![\w.-])/g) ?? []).some(
      (id) => prefixes.has(id.match(/^[A-Z]+/)[0]) && !items.has(id),
    );

  const raw = new Map();
  for (const n of nodes) raw.set(n.parent, [...(raw.get(n.parent) ?? []), n]);
  const over = (n) => Boolean(n.endedAt) && (raw.get(n.id) ?? []).every(over);
  function settle(n, parent, homed) {
    const own = named(n);
    if (!own && over(n) && isClosed(n)) return;
    const home = own ?? (homed ? null : guessed(n));
    add({ ...n, parent: home ?? parent });
    for (const k of raw.get(n.id) ?? []) settle(k, n.id, homed || Boolean(home));
  }
  for (const n of jarvis ? (raw.get(jarvis.id) ?? []) : []) settle(n, 'hub', false);
  for (const n of nodes) if (n.parent === null && n !== jarvis) settle(n, 'hub', false);

  // Several finished pieces of work under one parent become one node that lists them.
  const isWork = (n) => ['agent', 'shell', 'session'].includes(n.kind);
  const finished = (n) => isWork(n) && Boolean(n.endedAt) && of(n.id).every(finished);
  for (const [id, n] of [...all]) {
    const done = of(id).filter(finished);
    if (!done.length || finished(n)) continue;
    let group = done;
    if (done.length > 1 || of(done[0].id).length) {
      const list = done
        .flatMap((d) => [d, ...under(d.id)])
        .sort((a, b) => b.endedAt - a.endedAt)
        .map(({ id: key, title, kind, type, status, project, startedAt, endedAt, model, tokens }) => ({
          id: key,
          title,
          kind,
          type,
          status,
          project,
          startedAt,
          endedAt,
          model,
          tokens,
        }));
      const failed = list.filter((d) => d.status === 'failed').length;
      group = [
        {
          id: `done:${id}`,
          parent: id,
          kind: 'finished',
          status: 'done',
          title: `${list.length} finished`,
          note: failed ? `${failed} failed` : '',
          list,
        },
      ];
    }
    kids.set(id, [...of(id).filter((d) => !done.includes(d)), ...group]);
  }

  // A vertical or product with nothing left in it is not drawn.
  for (const kind of ['vertical', 'product'])
    for (const n of [...all.values()].filter((x) => x.kind === kind && x.id !== 'quick' && !of(x.id).length))
      kids.set(
        n.parent,
        of(n.parent).filter((x) => x !== n),
      );
  all.get('hub').hidden = hidden;

  const out = [];
  const emit = (n) => {
    if (['product', 'vertical', 'ticket', 'item', 'repo'].includes(n.kind)) {
      const inside = under(n.id);
      const live = inside.filter((x) => isWork(x) && !x.endedAt);
      const mood = ['working', 'silent'].find((s) => live.some((x) => x.status === s));
      const open = inside.filter((x) => x.kind === 'item' || (x.kind === 'ticket' && !OVER.test(x.note))).length;
      const needs = inside.filter((x) => x.needsYou).length;
      n = { ...n, status: mood ?? n.status ?? 'todo', needs, live: live.length };
      if (n.kind === 'product' || n.kind === 'vertical') {
        n.count = open;
        n.note = open
          ? [`${open} open`, n.mins ? `${n.mins} min` : needs && `${needs} need${needs === 1 ? 's' : ''} you`]
              .filter(Boolean)
              .join(' · ')
          : 'nothing open';
      }
    }
    out.push(n);
    of(n.id).forEach(emit);
  };
  emit(all.get('hub'));
  return out;
}
