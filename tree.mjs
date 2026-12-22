// Pure: turns raw session/agent records into nodes, finished work included.
import path from 'node:path';
import { config } from './config.mjs';

const FORGET_MS = 60 * 60_000; // an unfinished agent this silent was interrupted
const CONTAINERS = new Set(['Repositories', 'worktrees', 'repos', ...config.containers]); // folders that hold repos

// The repository folder the work happens in.
export function repoOf(cwd, roots) {
  const root = roots.find((r) => cwd === r || cwd?.startsWith(r + path.sep));
  if (!root) return null;
  const parts = path.relative(root, cwd).split(path.sep).filter(Boolean);
  while (parts.length > 1 && CONTAINERS.has(parts[0])) parts.shift();
  return parts[0] ?? (root.includes(' ') ? null : path.basename(root).replace(/^\./, ''));
}

// Label from that folder and the ticket named in the task.
export function projectLabel(cwd, title, roots) {
  const ticket = title?.match(/\b[A-Z]{2,8}-\d+\b/)?.[0];
  return [...new Set([ticket, repoOf(cwd, roots)].filter(Boolean))].join(' · ') || null;
}

export function build(sessions, { now, roots, silentMs }) {
  const nodes = [];
  const live = (lastActivity) => (now - lastActivity > silentMs ? 'silent' : 'working');

  for (const s of sessions) {
    const sid = `s:${s.sessionId}`;
    const last = s.digest.steps.at(-1);
    nodes.push({
      id: sid,
      parent: null,
      kind: 'session',
      title: s.name || s.sessionId.slice(0, 8),
      type: s.kind || 'session',
      status: s.status === 'busy' ? live(s.lastActivity) : 'idle',
      project: projectLabel(s.cwd, s.name, roots),
      repo: repoOf(s.cwd, roots),
      model: s.digest.model,
      tokens: s.digest.tokens,
      step: s.status === 'busy' ? (last ?? null) : null,
      steps: s.digest.steps,
      startedAt: s.startedAt,
      lastActivity: s.lastActivity,
    });

    const byId = new Map(s.agents.map((a) => [a.id, a]));
    const nodeId = (id) => (byId.has(id) ? `a:${s.sessionId}:${id}` : sid);
    const all = [];
    const agentNodes = new Map();
    for (const a of s.agents) {
      const end = byId.get(a.parentId)?.digest.ended[a.id] ?? s.digest.ended[a.id];
      const over = a.finished || (end && a.lastActivity <= end.at + 5000);
      // Left unfinished by an earlier run of this session, or interrupted: neither working nor finished.
      if (!over && (a.lastActivity < s.startedAt || now - a.lastActivity > FORGET_MS)) continue;
      const cwd = a.digest.cwd ?? s.cwd;
      const node = {
        id: nodeId(a.id),
        parent: nodeId(a.parentId),
        kind: 'agent',
        title: a.description || a.type || a.id,
        type: a.type || 'agent',
        status: over ? (end && !end.ok ? 'failed' : 'done') : live(a.lastActivity),
        project: projectLabel(cwd, a.description, roots),
        repo: repoOf(cwd, roots),
        model: a.digest.model ?? a.metaModel ?? null,
        tokens: a.digest.tokens,
        step: over ? null : (a.digest.steps.at(-1) ?? null),
        steps: a.digest.steps,
        startedAt: a.startedAt,
        lastActivity: a.lastActivity,
        endedAt: over ? a.lastActivity : null,
      };
      agentNodes.set(node.id, node);
      all.push(node);
    }

    const owners = [
      { id: sid, digest: s.digest, over: false, cwd: s.cwd },
      ...s.agents
        .filter((a) => agentNodes.has(nodeId(a.id)))
        .map((a) => ({
          id: nodeId(a.id),
          digest: a.digest,
          over: agentNodes.get(nodeId(a.id)).endedAt,
          cwd: a.digest.cwd ?? s.cwd,
        })),
    ];
    for (const o of owners) {
      for (const sh of o.digest.shells) {
        const end = o.digest.ended[sh.id] ?? s.digest.ended[sh.id];
        if (!end && (sh.startedAt < s.startedAt || o.over || (sh.until && now > sh.until))) continue; // its process is gone
        const heard = o.digest.heard[sh.id] ?? s.digest.heard[sh.id];
        all.push({
          id: `b:${s.sessionId}:${sh.id}`,
          parent: o.id,
          kind: 'shell',
          title: sh.title,
          type: 'background shell',
          watcher: sh.watcher,
          status: end ? (end.ok ? 'done' : 'failed') : 'working',
          project: projectLabel(o.cwd, sh.title, roots),
          repo: repoOf(o.cwd, roots),
          model: null,
          tokens: null,
          step: null,
          steps: [],
          startedAt: sh.startedAt,
          lastActivity: end?.at ?? heard ?? sh.startedAt,
          endedAt: end?.at ?? null,
        });
      }
    }

    const known = new Set(all.map((n) => n.id));
    for (const n of all) nodes.push(known.has(n.parent) ? n : { ...n, parent: sid });
  }
  return nodes;
}
