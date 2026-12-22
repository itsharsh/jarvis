// The README is all a new person has, so what it shows has to work as written.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { settings } from '../config.mjs';
import { parseBoard, parseFollowups, parseWork } from '../data.mjs';
import { closedIds, parsePending } from '../pending.mjs';
import { arrange } from '../work.mjs';

const read = (name) => fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const readme = read('README.md');
const blocks = (lang) => [...readme.matchAll(new RegExp(`\`\`\`${lang}\\n([\\s\\S]*?)\`\`\``, 'g'))].map((m) => m[1]);
/** The first JSON example that fits. */
const example = (what, fits) => {
  const found = blocks('json').find((b) => fits(JSON.parse(b)));
  assert.ok(found, `the README shows no ${what} example`);
  return found;
};

test('the settings example loads, and names every setting', () => {
  const file = JSON.parse(example('settings', (v) => 'ticketLimit' in v));
  settings(file, {}, '/home/someone');
  const unnamed = Object.keys(settings({}, {}, '/home/someone')).filter((k) => !(k in file));
  assert.deepEqual(unnamed, []);
});

test('every environment variable the server reads is written down', () => {
  const docs = readme + read('VOICE.md');
  const code = fs
    .readdirSync(new URL('..', import.meta.url))
    .filter((f) => f.endsWith('.mjs'))
    .map(read)
    .join('\n');
  const names = [...new Set(code.match(/\b(JARVIS_[A-Z_]+|CLAUDE_CONFIG_DIR)\b/g))];
  assert.deepEqual(
    names.filter((n) => !docs.includes(n)),
    [],
  );
});

test('the work, board and tracker examples put a ticket, an action and a to-do on the map', () => {
  const work = parseWork(example('work.json', (v) => 'products' in v));
  const board = parseBoard(example('board.json', (v) => v.items?.some((i) => i.ticket)));
  const [tracker] = blocks('markdown');
  assert.ok(tracker, 'the README shows no tracker example');
  const nodes = arrange({ nodes: [], work, board, groups: parsePending(tracker), closed: closedIds(tracker) });
  const titles = nodes.map((n) => `${n.kind} ${n.title}`);
  for (const want of ['product My shop', 'ticket SHOP-1 Add a basket', 'repo shop-web', 'item Pick a payment provider'])
    assert.ok(titles.includes(want), `${want} is not on the map: ${titles.join(' | ')}`);
  assert.ok(parsePending(tracker).length);
});

test('the follow-ups example is read', () => {
  const raw = blocks('json').find((b) => b.includes('waitingFor'));
  assert.equal(parseFollowups(raw).length, 1);
});
