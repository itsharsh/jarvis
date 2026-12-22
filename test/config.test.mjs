import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { load, settings } from '../config.mjs';

test('neutral defaults, with no folders shown', () => {
  const c = settings({}, {}, '/me');
  assert.deepEqual(
    [c.name, c.host, c.port, c.data, c.roots, c.tracker, c.ticketLimit, c.dayLimit, c.toolRepos],
    ['Jarvis', 'jarvis.localhost', 3011, '/me/.jarvis', [], null, 25, 50, []],
  );
});

test('a file sets the values and the environment wins', () => {
  const file = { name: 'Jarvis Lab', data: '~/.lab', roots: ['~/Lab Files', '/srv/x'], tracker: '~/t.md', port: 4000 };
  const c = settings(file, {}, '/me');
  assert.deepEqual([c.data, c.roots, c.tracker, c.port], ['/me/.lab', ['/me/Lab Files', '/srv/x'], '/me/t.md', 4000]);
  const env = { JARVIS_DATA: '/d', JARVIS_ROOTS: '/a:/b', JARVIS_TRACKER: '/t', JARVIS_PORT: '5000' };
  const e = settings(file, env, '/me');
  assert.deepEqual([e.data, e.roots, e.tracker, e.port], ['/d', ['/a', '/b'], '/t', 5000]);
});

test('mistakes are refused, and so is an address off this computer', () => {
  assert.throws(() => settings({ nmae: 'x' }), /unknown setting: nmae/);
  assert.throws(() => settings({ roots: '~/x' }), /roots must be a list/);
  assert.throws(() => settings({ name: '' }), /name must be text/);
  for (const dayLimit of [0, -1, '50', null]) assert.throws(() => settings({ dayLimit }), /dayLimit must be a number/);
  for (const host of ['example.com', 'localhost.example.com', 'evil-localhost'])
    assert.throws(() => settings({ host }), /host must end/);
});

test('the file beside the repository is found; a named one must exist', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-config-'));
  t.after(() => fs.rm(dir, { recursive: true }));
  const here = path.join(dir, 'repo');
  assert.equal(load({}, here).name, 'Jarvis');
  await fs.writeFile(path.join(dir, 'jarvis.config.json'), '{"name":"Jarvis Lab"}');
  assert.equal(load({}, here).name, 'Jarvis Lab');
  assert.equal(load({ JARVIS_CONFIG: '' }, here).name, 'Jarvis');
  assert.throws(() => load({ JARVIS_CONFIG: path.join(dir, 'none.json') }, here), /ENOENT/);
  await fs.writeFile(path.join(dir, 'jarvis.config.json'), '{');
  assert.throws(() => load({}, here), /jarvis\.config\.json: /);
});
