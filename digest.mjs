import { costOf, dayOf } from './cost.mjs';

// Pure: turns transcript rows into the few facts the page may show.
// Privacy: only names, times, counts, tool names and Claude's own short step descriptions are kept.
// Prompts, replies, commands, paths, inputs, outputs and env values are never stored.
const MAX_STEPS = 12;
const MAX_TEXT = 100;
const PATHS = { Bash: 'command', Read: 'file_path', Edit: 'file_path', Write: 'file_path', Grep: 'path', Glob: 'path' };
const DESCRIBED = new Set(['Bash', 'Monitor', 'Agent', 'Task']); // tools whose `description` is a short label, not content

export const newDigest = () => ({
  model: null,
  tokens: 0,
  cost: {}, // day -> USD, an estimate
  calls: { tool: 0, other: 0 }, // file and shell calls in the setup's own repositories, and elsewhere
  cwd: null,
  steps: [],
  shells: [],
  ended: {},
  heard: {}, // task -> when it last reported
  badLines: 0,
  _msg: null,
  _calls: {},
});

const NEEDED = [
  '"type":"assistant"',
  '"backgroundTaskId"',
  '"persistent"',
  '<task-notification>',
  'Successfully stopped task',
];

/** Whether a call works in one of `repos`: by the paths it names, else by the folder it runs in. */
function inRepos(where, cwd, repos) {
  const named = /(^|[\s"'=])(~?\/)/.test(where) ? where : `${cwd}/`;
  return repos.some((r) => named.split(/[/\s"';]+/).includes(r));
}

export function digestLine(d, line, toolRepos = []) {
  if (!NEEDED.some((s) => line.includes(s))) return;
  let row;
  try {
    row = JSON.parse(line);
  } catch {
    d.badLines++;
    return;
  }
  const at = Date.parse(row.timestamp) || 0;

  if (row.type === 'assistant') {
    const { id, model, usage, content } = row.message ?? {};
    if (row.cwd) d.cwd = row.cwd;
    if (model && model !== '<synthetic>') d.model = model;
    if (usage) {
      // one message spans several rows and repeats its usage: count it once
      const total = (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.output_tokens ?? 0);
      d.tokens += total - (d._msg?.id === id ? d._msg.total : 0);
      if (d._msg?.id === id) d.cost[d._msg.day] -= d._msg.usd;
      const day = dayOf(at);
      const usd = costOf(model, usage);
      d.cost[day] = (d.cost[day] ?? 0) + usd;
      d._msg = { id, total, day, usd };
    }
    for (const c of Array.isArray(content) ? content : []) {
      if (c.type !== 'tool_use') continue;
      if (PATHS[c.name])
        d.calls[inRepos(String(c.input?.[PATHS[c.name]] ?? ''), row.cwd, toolRepos) ? 'tool' : 'other']++;
      const text =
        DESCRIBED.has(c.name) && typeof c.input?.description === 'string' ? c.input.description.slice(0, MAX_TEXT) : '';
      d.steps.push({ at, tool: c.name, text });
      if (d.steps.length > MAX_STEPS) d.steps.shift();
      if (c.name === 'Bash' || c.name === 'Monitor') d._calls[c.id] = text;
    }
    return;
  }

  const shellId = row.type === 'user' && row.toolUseResult?.backgroundTaskId;
  if (shellId) {
    const callId = row.message?.content?.[0]?.tool_use_id;
    d.shells.push({ id: shellId, title: d._calls[callId] || 'Background command', startedAt: at });
    return;
  }

  const watch = row.type === 'user' && row.toolUseResult;
  if (watch?.taskId && 'persistent' in watch) {
    const title = d._calls[row.message?.content?.[0]?.tool_use_id] || 'Watcher';
    // One with a time limit ends by itself, and its notice has no status.
    const until = watch.persistent ? null : at + watch.timeoutMs;
    d.shells.push({ id: watch.taskId, title, startedAt: at, watcher: true, until });
    return;
  }

  // Stopping a task leaves only this result, never a notice.
  const stopped = row.type === 'user' && row.toolUseResult;
  if (stopped?.task_id && String(stopped.message).startsWith('Successfully stopped task')) {
    d.ended[stopped.task_id] = { at, ok: true };
    return;
  }

  const note =
    row.type === 'queue-operation' && row.operation === 'enqueue'
      ? row.content
      : row.type === 'user'
        ? row.message?.content
        : null;
  if (typeof note !== 'string' || !note.includes('<task-notification>')) return;
  const task = note.match(/<task-id>([\w-]+)<\/task-id>/)?.[1];
  const status = note.match(/<status>(\w+)<\/status>/)?.[1];
  if (task && !status) d.heard[task] = at;
  if (task && status) d.ended[task] = { at, ok: status === 'completed' };
}
