// Read-only: collects live work sessions, their agents and background shells from Claude Code's own files.
import fs from 'node:fs/promises';
import path from 'node:path';
import { dayOf } from './cost.mjs';
import { digestLine, newDigest } from './digest.mjs';
import { inside } from './paths.mjs';

const CHUNK = 4 * 1024 * 1024;
const HEAD = 64 * 1024; // the folder a session started in is written near the top
const SPEND_MS = 15_000;

const TICKET = /\b[A-Z][A-Z0-9]{1,9}-\d+\b/;

const pidAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

export function createScanner({
  claudeDir,
  roots,
  toolRepos = [],
  background = [],
  isAlive = pidAlive,
  now = Date.now,
}) {
  const jsonCache = new Map(); // path -> { mtimeMs, value }
  const logs = new Map(); // path -> { offset, rest, digest }
  const projectOf = new Map(); // sessionId -> project folder
  const startedIn = new Map(); // transcript -> folder
  let spend = { today: 0, agents: [] };
  let spendAt = -Infinity;
  let problems;
  const lastIn = {}; // background folder -> when something last ran in it
  const seenIn = (cwd, at) => {
    for (const p of background) if (inside(cwd, [p.path])) lastIn[p.path] = Math.max(lastIn[p.path] ?? 0, at);
  };

  const list = (dir) => fs.readdir(dir).catch(() => []);
  const stat = (file) => fs.stat(file).catch(() => null);

  // A file caught mid-write fails to parse: keep the last good value so nodes don't flicker.
  async function readJson(file) {
    const st = await stat(file);
    if (!st) return null;
    const hit = jsonCache.get(file);
    if (hit?.mtimeMs === st.mtimeMs) return hit.value;
    try {
      const value = JSON.parse(await fs.readFile(file, 'utf8'));
      jsonCache.set(file, { mtimeMs: st.mtimeMs, value });
      return value;
    } catch {
      if (!hit) problems.add(path.basename(file));
      return hit?.value ?? null;
    }
  }

  // Follows a transcript: each call reads only what was added since the last one.
  async function follow(file, size) {
    let log = logs.get(file);
    if (!log || size < log.offset) logs.set(file, (log = { offset: 0, rest: Buffer.alloc(0), digest: newDigest() }));
    if (size > log.offset) {
      const fh = await fs.open(file, 'r');
      try {
        while (log.offset < size) {
          const { buffer, bytesRead } = await fh.read(
            Buffer.alloc(Math.min(CHUNK, size - log.offset)),
            0,
            undefined,
            log.offset,
          );
          if (!bytesRead) break;
          log.offset += bytesRead;
          const data = Buffer.concat([log.rest, buffer.subarray(0, bytesRead)]);
          const end = data.lastIndexOf(10) + 1;
          log.rest = data.subarray(end);
          for (const line of data.toString('utf8', 0, end).split('\n')) digestLine(log.digest, line, toolRepos);
        }
      } finally {
        await fh.close();
      }
    }
    if (log.digest.badLines) problems.add(path.basename(file));
    return log.digest;
  }

  const tryFollow = (file, st) =>
    follow(file, st.size).catch(() => {
      problems.add(path.basename(file));
      return newDigest();
    });

  async function findProject(sessionId) {
    if (projectOf.has(sessionId)) return projectOf.get(sessionId);
    const root = path.join(claudeDir, 'projects');
    for (const p of await list(root)) {
      const dir = path.join(root, p);
      if (await stat(path.join(dir, `${sessionId}.jsonl`))) {
        projectOf.set(sessionId, dir);
        return dir;
      }
    }
    return null;
  }

  async function readAgents(dir) {
    const metas = (await list(dir)).filter((f) => f.endsWith('.meta.json'));
    const agents = await Promise.all(
      metas.map(async (f) => {
        const base = path.join(dir, f.slice(0, -'.meta.json'.length));
        const [metaStat, log] = await Promise.all([stat(`${base}.meta.json`), stat(`${base}.jsonl`)]);
        const seen = log ?? metaStat;
        if (!seen) return null;
        const meta = await readJson(`${base}.meta.json`);
        if (!meta) return null;
        return {
          id: path.basename(base).replace(/^agent-/, ''),
          parentId: meta.parentAgentId ?? null,
          type: meta.agentType,
          description: meta.description,
          finished: meta.finished === true,
          startedAt: seen.birthtimeMs,
          lastActivity: seen.mtimeMs,
          digest: log ? await tryFollow(`${base}.jsonl`, log) : newDigest(),
          metaModel: meta.model,
        };
      }),
    );
    return agents.filter(Boolean);
  }

  async function folderOf(file) {
    if (startedIn.has(file)) return startedIn.get(file);
    const fh = await fs.open(file, 'r');
    try {
      const { buffer, bytesRead } = await fh.read(Buffer.alloc(HEAD), 0, HEAD, 0);
      const cwd = buffer.toString('utf8', 0, bytesRead).match(/"cwd":("(?:[^"\\]|\\.)*")/)?.[1];
      if (cwd) startedIn.set(file, JSON.parse(cwd));
      return cwd && startedIn.get(file);
    } finally {
      await fh.close();
    }
  }

  // Ended sessions count too, so spend is read from the transcripts and not from what is on the map.
  async function readSpend() {
    const today = dayOf(now());
    const root = path.join(claudeDir, 'projects');
    const slugs = roots.map((r) => r.replace(/[^a-zA-Z0-9]/g, '-')); // how Claude Code names project folders
    const total = { today: 0, agents: [] };
    for (const p of await list(root)) {
      if (!slugs.some((s) => p === s || p.startsWith(`${s}-`))) continue;
      for (const f of await list(path.join(root, p))) {
        if (!f.endsWith('.jsonl')) continue;
        const file = path.join(root, p, f);
        const st = await stat(file);
        const cwd = st && (await folderOf(file).catch(() => null));
        if (!inside(cwd, roots)) continue;
        seenIn(cwd, st.mtimeMs);
        if (dayOf(st.mtimeMs) === today) total.today += (await tryFollow(file, st)).cost[today] ?? 0;
        const dir = path.join(file.slice(0, -'.jsonl'.length), 'subagents');
        const metas = new Map();
        for (const m of await list(dir))
          if (m.endsWith('.meta.json'))
            metas.set(m.slice(0, -'.meta.json'.length), (await readJson(path.join(dir, m))) ?? {});
        for (const id of metas.keys()) {
          const log = path.join(dir, `${id}.jsonl`);
          const logStat = await stat(log);
          if (!logStat) continue;
          const titles = [];
          const seen = new Set(); // a parent chain that loops must not hang the scan
          for (let at = id; metas.has(at) && !seen.has(at); at = `agent-${metas.get(at).parentAgentId}`) {
            seen.add(at);
            titles.push(metas.get(at).description);
          }
          const recent = dayOf(logStat.mtimeMs) === today;
          const named = titles.some((t) => TICKET.test(t ?? ''));
          if (!recent && !named) continue;
          const { cost, calls } = await tryFollow(log, logStat);
          total.today += cost[today] ?? 0;
          // A task may name a ticket only as an example while the agent works on this setup itself.
          if (!named || calls.tool > calls.other) continue;
          total.agents.push({
            titles,
            usd: Object.values(cost).reduce((a, b) => a + b, 0),
            today: cost[today] ?? 0,
          });
        }
      }
    }
    return total;
  }

  return async function scan() {
    problems = new Set();
    const dir = path.join(claudeDir, 'sessions');
    if (!(await stat(dir))) return { sessions: [], problems: ['Claude Code session folder'] };
    const files = (await list(dir)).filter((f) => f.endsWith('.json'));
    const sessions = await Promise.all(
      files.map(async (f) => {
        const reg = await readJson(path.join(dir, f));
        if (!reg?.sessionId || !inside(reg.cwd, roots) || !isAlive(Number(reg.pid))) return null;
        seenIn(reg.cwd, now());
        const startedAt = Number(reg.startedAt);
        const project = await findProject(reg.sessionId);
        const logFile = project && path.join(project, `${reg.sessionId}.jsonl`);
        const log = logFile && (await stat(logFile));
        if (!log && now() - startedAt > 60_000 && reg.status === 'busy')
          problems.add(`transcript of ${reg.name || 'a session'}`);
        return {
          sessionId: reg.sessionId,
          name: reg.name,
          status: reg.status,
          kind: reg.kind,
          cwd: reg.cwd,
          startedAt,
          lastActivity: log ? log.mtimeMs : Number(reg.updatedAt ?? reg.startedAt),
          digest: log ? await tryFollow(logFile, log) : newDigest(),
          agents: project ? await readAgents(path.join(project, reg.sessionId, 'subagents')) : [],
        };
      }),
    );
    // After the sessions, so no transcript is followed twice at once.
    if (now() - spendAt >= SPEND_MS) {
      spend = await readSpend();
      spendAt = now();
    }
    return {
      spend,
      lastIn: { ...lastIn },
      sessions: sessions.filter(Boolean).sort((a, b) => a.startedAt - b.startedAt),
      problems: [...problems],
    };
  };
}
