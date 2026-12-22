// What differs between setups: name, address, folders, dictation words and spend limits. Everything else is shared code.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inside } from './paths.mjs';

const DEFAULTS = {
  name: 'Jarvis', // also the name of the Claude Code session at the centre
  host: 'jarvis.localhost',
  port: 3011,
  data: '~/.jarvis',
  roots: [], // only sessions started in these folders are shown
  tracker: null,
  containers: [], // more folder names that only hold repositories
  words: [], // more words for dictation to expect
  ticketLimit: 25, // USD, an estimate; Start is refused above it
  dayLimit: 50, // for ticket work only
  toolRepos: [], // repositories of the setup itself; work in them is never ticket work
  background: [], // folders inside `roots` whose sessions are listed under Background, not on the map: a path, or { path, name, about }
  refresh: null, // { command: [program, ...arguments], everyMinutes }: brings the board copy up to date
};
const DEMO_PORT = 3060; // beside a real console, not instead of it
const LISTS = ['roots', 'containers', 'words', 'toolRepos'];
const HOST = /^([a-z0-9-]+\.)*localhost$/;

const expand = (p, home) => (p === '~' || p.startsWith('~/') ? path.join(home, p.slice(1)) : path.resolve(p));

/** A background folder is named by the setting, or by its own name; never by what its session was asked. */
function placeOf(entry, home) {
  const { path: dir, name, about } = (typeof entry === 'string' ? { path: entry } : entry) ?? {};
  const isText = (v) => typeof v === 'string' && v !== '';
  if (!isText(dir) || [name, about].some((v) => v !== undefined && !isText(v)))
    throw new Error('background must be a list of paths, or of { path, name, about }');
  const full = expand(dir, home);
  return { path: full, name: name ?? path.basename(full), about };
}

/** The refresh command is started as it stands, without a shell, and comes from the settings file only. */
function refreshOf(entry, home) {
  if (entry === null) return null;
  const { command, everyMinutes = 5, ...rest } = entry ?? {};
  const isText = (v) => typeof v === 'string' && v !== '';
  if (!Array.isArray(command) || !command.length || !command.every(isText) || Object.keys(rest).length)
    throw new Error('refresh must be { command: [program, ...arguments], everyMinutes }');
  if (!Number.isFinite(everyMinutes) || everyMinutes < 1) throw new Error('refresh.everyMinutes must be 1 or more');
  return { command: command.map((part) => (part.startsWith('~/') ? expand(part, home) : part)), everyMinutes };
}

/** The settings from a parsed file, with defaults. Environment variables win. */
export function settings(file = {}, env = {}, home = os.homedir()) {
  const unknown = Object.keys(file).filter((k) => !(k in DEFAULTS));
  if (unknown.length) throw new Error(`unknown setting: ${unknown.join(', ')}`);
  const all = { ...DEFAULTS, ...file };
  for (const k of LISTS)
    if (!Array.isArray(all[k]) || all[k].some((v) => typeof v !== 'string'))
      throw new Error(`${k} must be a list of text`);
  for (const k of ['name', 'host', 'data'])
    if (typeof all[k] !== 'string' || !all[k]) throw new Error(`${k} must be text`);
  for (const k of ['ticketLimit', 'dayLimit'])
    if (!Number.isFinite(all[k]) || all[k] <= 0) throw new Error(`${k} must be a number above 0`);
  if (!HOST.test(all.host)) throw new Error('host must end in localhost'); // the page is for this computer only
  if (!Array.isArray(all.background)) throw new Error('background must be a list');
  const background = all.background.map((b) => placeOf(b, home));
  const own = all.roots.map((r) => expand(r, home));
  if (!background.every((b) => inside(b.path, own))) throw new Error('background folders must be inside roots');
  const roots =
    env.JARVIS_ROOTS?.split(':')
      .filter(Boolean)
      .map((r) => expand(r, home)) ?? own;
  const tracker = env.JARVIS_TRACKER || all.tracker;
  return {
    ...all,
    port: Number(env.JARVIS_PORT) || all.port,
    data: expand(env.JARVIS_DATA || all.data, home),
    roots,
    background: background.filter((b) => inside(b.path, roots)),
    tracker: tracker ? expand(tracker, home) : null,
    refresh: refreshOf(all.refresh, home),
  };
}

/**
 * Reads JARVIS_CONFIG, or jarvis.config.json in the folder that holds this repository. Empty means no file.
 * The demo reads no file and takes only the port from the environment.
 */
export function load(
  env = process.env,
  here = path.dirname(fileURLToPath(import.meta.url)),
  demo = process.argv.includes('--demo'),
) {
  if (demo) return { ...settings({ port: DEMO_PORT }, { JARVIS_PORT: env.JARVIS_PORT }), demo };
  const file = env.JARVIS_CONFIG ?? path.join(here, '..', 'jarvis.config.json');
  let raw = '{}';
  try {
    if (file) raw = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT' || env.JARVIS_CONFIG) throw e;
  }
  try {
    return settings(JSON.parse(raw), env);
  } catch (e) {
    throw new Error(`${file}: ${e.message}`, { cause: e });
  }
}

export const config = load();
export const HOSTS = [...new Set(['localhost', '127.0.0.1', '[::1]', config.host])];
