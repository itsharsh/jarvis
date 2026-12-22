import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createDemo, LOOP_MS } from '../demo.mjs';

const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 3067;
const MARK = 'PLANTED';

/** A home folder holding everything the console reads for real, each file marked. */
async function plant(t) {
  const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-demo-')));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const put = async (file, value) => {
    await fs.mkdir(path.dirname(path.join(home, file)), { recursive: true });
    await fs.writeFile(path.join(home, file), typeof value === 'string' ? value : JSON.stringify(value));
  };
  const work = path.join(home, 'projects');
  await fs.mkdir(work);
  await put('config.json', { roots: [work], tracker: '~/tracker.md', name: `${MARK} name` });
  await put('tracker.md', `## ${MARK} section\n- [ ] ${MARK} tracker item\n`);
  await put('.jarvis/board.json', { items: [{ id: 'P1', title: `${MARK} board item` }] });
  await put('.jarvis/work.json', { products: [{ name: `${MARK} product`, verticals: [] }] });
  await put('.jarvis/items.json', { P1: { question: `${MARK} question` } });
  await put('.jarvis/inbox.jsonl', `${JSON.stringify({ id: '1', at: 1, type: 'message', text: `${MARK} sent` })}\n`);
  await put('.claude/sessions/1.json', { sessionId: 's', pid: process.pid, cwd: work, name: `${MARK} session` });
  return home;
}

const firstSnapshot = () =>
  new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: PORT, path: '/events' }, (res) => {
      let text = '';
      res.on('data', (chunk) => {
        text += chunk;
        const line = text.match(/^data: (\{.*)\n\n/m);
        if (!line) return;
        req.destroy();
        resolve(JSON.parse(line[1]));
      });
    });
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error('no snapshot')));
  });

test('the demo serves a made-up board and touches no file of the owner', async (t) => {
  const home = await plant(t);
  const child = spawn(
    process.execPath,
    ['--import', path.join(REPO, 'test/helpers/fs-spy.mjs'), path.join(REPO, 'server.mjs'), '--demo'],
    {
      env: {
        HOME: home,
        JARVIS_PORT: String(PORT),
        // Everything that would point the console at real files; the demo has to ignore all of it.
        JARVIS_CONFIG: path.join(home, 'config.json'),
        JARVIS_DATA: path.join(home, '.jarvis'),
        JARVIS_ROOTS: path.join(home, 'projects'),
        JARVIS_TRACKER: path.join(home, 'tracker.md'),
        CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  t.after(() => child.kill());
  let log = '';
  child.stderr.on('data', (d) => (log += d));
  await new Promise((resolve, reject) => {
    child.stdout.on('data', (d) => d.includes('http://') && resolve());
    child.on('exit', () => reject(new Error(log)));
  });

  // The address is printed just before the port opens.
  let snapshot;
  for (let tries = 0; !snapshot; tries++)
    snapshot = await firstSnapshot().catch(async (e) => {
      if (e.code !== 'ECONNREFUSED' || tries > 100) throw e;
      await new Promise((r) => setTimeout(r, 50));
    });
  assert.ok(!JSON.stringify(snapshot).includes(MARK), 'the page received the owner’s data');
  await new Promise((done) => http.get({ host: '127.0.0.1', port: PORT }, (res) => res.resume().on('end', done)));
  await new Promise((done) => setTimeout(done, 200)); // let the report arrive
  const page = path.join(REPO, 'web', 'dist', 'index.html');
  assert.ok(log.split('\n').includes(`fs readFile ${page}`), 'the spy saw nothing');
  const touched = log
    .split('\n')
    .filter((line) => line.startsWith('fs '))
    .map((line) => line.slice(line.indexOf(' ', 3) + 1))
    .filter((file) => !path.resolve(file).startsWith(REPO + path.sep)); // its own code and built page are fine
  assert.deepEqual([...new Set(touched)], [], 'the demo touched files outside its own folder');
  assert.ok(snapshot.nodes.some((n) => n.kind === 'ticket'));
  assert.ok(snapshot.nodes.some((n) => n.kind === 'agent' && n.status === 'live'));
});

test('agents start, finish and the story starts over', async () => {
  let time = 1_000_000;
  const demo = createDemo({ now: () => time });
  const at = async (seconds) => {
    time = 1_000_000 + seconds * 1000;
    return (await demo.scan()).sessions[0].agents;
  };
  assert.equal((await at(0)).length, 2);
  assert.equal((await at(11)).find((a) => a.id === 'lamp').finished, false);
  const later = await at(16);
  assert.equal(later.length, 9);
  assert.equal(later.find((a) => a.id === 'lamp').finished, true);
  assert.equal((await at(LOOP_MS / 1000)).length, 2);
  assert.equal(await demo.readData('sessions.json'), null);
});

test('what the page sends in the demo stays in memory', async () => {
  const demo = createDemo({ now: () => 5 });
  await demo.channel.append({ type: 'message', text: 'hello' });
  await demo.channel.append({ type: 'approve', itemId: 'D1', action: 'go' });
  const { messages, answers } = await demo.channel.read();
  assert.deepEqual(
    messages.map((m) => m.from),
    ['user', 'jarvis', 'user', 'jarvis'], // the demo answers each one
  );
  assert.deepEqual(
    answers.map((a) => a.type),
    ['approve'],
  );
  assert.equal((await demo.channel.read({ since: 5 })).messages.length, 0);
});
