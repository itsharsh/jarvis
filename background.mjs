// Pure: takes what only keeps things running (shells, watchers and the folders set as background) off the map, into a list.
import { inside } from './paths.mjs';
import { iso, only } from './snapshot.mjs';

const GRACE_MS = 5 * 60_000; // a background session may restart itself; gone for longer, it has stopped
const FAILED_MS = 60 * 60_000; // how long a failed command stays listed

/** `lastIn` is when each background folder last had activity, for the ones with nothing running. */
export function splitBackground(nodes, { sessions, places = [], lastIn = {}, now, hubName }) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const placeOf = new Map(); // session node -> its background folder
  for (const s of sessions) {
    const place = s.name !== hubName && places.find((p) => inside(s.cwd, [p.path]));
    if (place) placeOf.set(`s:${s.sessionId}`, place);
  }
  const nameOf = (n) => placeOf.get(n.id)?.name ?? n.title;
  function starter(n) {
    const session = byId.get(`s:${n.id.split(':')[1]}`);
    return [...new Set([byId.get(n.parent), session].filter(Boolean).map(nameOf))].join(', in ');
  }

  const list = [];
  for (const n of nodes) {
    const place = placeOf.get(n.id);
    if (place)
      list.push({
        id: n.id,
        kind: 'session',
        label: place.name,
        about: place.about,
        status: n.status === 'working' ? 'running' : n.status,
        startedAt: iso(n.startedAt),
        lastActivity: iso(n.lastActivity),
      });
    const failed = n.status === 'failed';
    if (n.kind !== 'shell' || (n.endedAt && !(failed && now - n.endedAt < FAILED_MS))) continue;
    list.push({
      id: n.id,
      kind: n.watcher ? 'watcher' : 'shell',
      label: n.title,
      status: failed ? 'failed' : 'running',
      startedAt: iso(n.startedAt),
      lastActivity: n.lastActivity > n.startedAt ? iso(n.lastActivity) : undefined,
      startedBy: starter(n),
    });
  }
  const present = new Set(placeOf.values());
  places.forEach((place, i) => {
    if (present.has(place)) return;
    const last = lastIn[place.path];
    list.push({
      id: `place:${i}`,
      kind: 'session',
      label: place.name,
      about: place.about,
      status: now - (last ?? 0) < GRACE_MS ? 'restarting' : 'stopped',
      lastActivity: iso(last),
    });
  });

  const rank = (b) => (b.status === 'failed' || b.status === 'stopped' ? 0 : b.kind === 'session' ? 1 : 2);
  return {
    // An agent that a background session started is real work: it stays, on its own.
    nodes: nodes
      .filter((n) => n.kind !== 'shell' && !placeOf.has(n.id))
      .map((n) => (placeOf.has(n.parent) ? { ...n, parent: null } : n)),
    background: list.sort((a, b) => rank(a) - rank(b)).map((b) => only(b)),
  };
}
