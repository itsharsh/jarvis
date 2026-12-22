// Keeps the board copy fresh by running the one command named in the settings file. Nothing from a request reaches it.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { guard, reply } from './channel.mjs';

const MINUTE = 60_000;
const GRACE_MS = 3000; // between asking a run to stop and killing it

/** Ends a run and whatever it started: each run leads its own process group. */
function kill(child, signal) {
  try {
    process.kill(-child.pid, signal);
  } catch {
    // already gone
  }
}

/**
 * Runs the command every `everyMinutes`, one run at a time, and earlier when a click asks for it.
 * `copiedAt` gives the time of the copy on disk, in milliseconds, or 0.
 */
export function createRefresh({
  command: [file, ...args],
  everyMinutes,
  copiedAt,
  token = randomBytes(32).toString('hex'),
  minGapMs = MINUTE,
  timeoutMs = 2 * MINUTE,
  now = Date.now,
}) {
  const every = everyMinutes * MINUTE;
  let child = null;
  let timer = null;
  let startedAt = -Infinity;
  let error; // why the last run failed
  let stopped = false;

  /** A failed run waits for its next slot like any other. */
  const plan = (ms) => {
    clearTimeout(timer);
    if (!stopped) timer = setTimeout(run, Math.max(0, ms));
  };

  function run() {
    if (stopped) return;
    plan(every); // first, so a run that outlasts its slot does not end the schedule
    if (child) return;
    startedAt = now();
    let late = false;
    const mine = spawn(file, args, { stdio: 'ignore', detached: true });
    child = mine;
    const limit = setTimeout(() => {
      late = true;
      kill(mine, 'SIGTERM');
      setTimeout(() => child === mine && kill(mine, 'SIGKILL'), GRACE_MS).unref();
    }, timeoutMs);
    const end = (why) => {
      if (child !== mine) return;
      clearTimeout(limit);
      child = null;
      error = why;
      if (why && !stopped) console.error('board refresh failed:', why);
    };
    mine.on('error', (e) => end(`the command could not start (${e.code ?? 'unknown reason'})`));
    mine.on('exit', (code, signal) => {
      if (late) end(`it took longer than ${Math.round(timeoutMs / 1000)} seconds`);
      else end(code === 0 ? undefined : `the command ended with ${signal ?? `code ${code}`}`);
    });
  }

  /** What a click gets: a run, unless one is under way, the copy is new enough, or one ran within the last minute. */
  async function ask() {
    if (child) return 'running';
    if (!error && now() - (await copiedAt()) <= minGapMs) return 'fresh';
    if (child) return 'running';
    if (now() - startedAt < minGapMs) return 'wait';
    run();
    return 'running';
  }

  return {
    state: () => ({ running: Boolean(child), ...(error && { error }) }),
    async start() {
      const age = now() - (await copiedAt());
      if (!child) plan(every - age);
    },
    ask,
    async handle(req, res) {
      const refused = guard(req, token);
      req.resume(); // the body says nothing
      if (refused) return reply(res, ...refused);
      return reply(res, 202, { state: await ask() });
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      if (child) kill(child, 'SIGTERM');
    },
  };
}
