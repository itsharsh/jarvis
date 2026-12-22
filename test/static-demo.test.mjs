// The demo as a static site: the same page and story with no server, and nothing that could read anyone's data.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import normal from '../web/vite.config.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-build-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

async function built(config, name) {
  const outDir = path.join(tmp, name);
  await build({ ...config, logLevel: 'silent', build: { ...config.build, outDir } });
  const files = fs.readdirSync(outDir, { recursive: true }).map(String);
  const text = (end) =>
    files
      .filter((f) => f.endsWith(end))
      .map((f) => fs.readFileSync(path.join(outDir, f), 'utf8'))
      .join('\n');
  return { files, js: text('.js'), html: text('.html') };
}

const demoConfig = async () => (await import('../web/vite.demo.config.mjs')).default;

test('the static demo carries the story and the labels, and no way to a server', async () => {
  const { files, js, html } = await built(await demoConfig(), 'demo');
  for (const want of ['Tide Clock', 'Demo, made-up projects', 'https://github.com/itsharsh/jarvis'])
    assert.ok(js.includes(want), `missing: ${want}`);
  assert.ok(js.includes('Developed by') && js.includes('https://itsharsh.com'));
  for (const never of [
    'jarvis-map',
    'EventSource',
    '/events',
    '/inbox',
    '/dictate',
    '/refresh',
    'x-jarvis-token',
    'getUserMedia',
  ])
    assert.ok(!js.includes(never), `must not be in the demo: ${never}`);
  for (const want of ['og:title', 'og:description', 'og:image', 'twitter:card', 'og:image:alt', 'name="description"'])
    assert.ok(html.includes(want), `missing: ${want}`);
  assert.ok(html.includes('https://jarvis.itsharsh.com/og.png'));
  for (const want of ['Want to build yours? Find the instructions here', 'https://itsharsh.com/treasure/jarvis'])
    assert.equal(js.split(want).length, 2, `once in the demo: ${want}`);
  for (const file of ['og.png', 'icon.svg', 'favicon.ico']) assert.ok(files.includes(file), `missing: ${file}`);
  assert.ok(!files.includes('mic-worklet.js'));
  assert.deepEqual(
    files.filter((f) => /\.(wasm|onnx)$|detector|natural|kokoro/i.test(f)),
    [],
  ); // the voice libraries stay out
});

test('the normal build has the credit and none of the demo', async () => {
  const { js, files, html } = await built(normal, 'normal');
  // The voice detector is there, but nothing asks for it before a conversation starts.
  assert.ok(files.some((f) => /silero.*\.onnx$/.test(f)) && files.some((f) => f.endsWith('.wasm')));
  const first = html.match(/src="\/(assets\/[^"]+)"/)[1];
  assert.ok(!html.includes('detector'));
  assert.ok(!fs.readFileSync(path.join(tmp, 'normal', first), 'utf8').includes('wasmPaths'));
  assert.ok(js.includes('Developed by') && js.includes('/events'));
  for (const never of ['Tide Clock', 'Demo, made-up projects', 'build yours', '/treasure/'])
    assert.ok(!js.includes(never), never);
});

test('without JavaScript the page still says what it is, with no inline style or script', async () => {
  for (const [config, name] of [
    [await demoConfig(), 'demo-plain'],
    [normal, 'normal-plain'],
  ]) {
    const { html } = await built(config, name);
    const root = html.slice(html.indexOf('<div id="root">'), html.indexOf('</body>'));
    for (const want of ['Claude Code', 'JavaScript', 'https://github.com/itsharsh/jarvis"', 'https://itsharsh.com"'])
      assert.ok(root.includes(want), `${name} is missing: ${want}`);
    assert.ok(!/<style|\sstyle=|<script(?![^>]*\ssrc=)/.test(html), `${name} has inline style or script`);
  }
});

test('the browser runs the same story as the server demo, and keeps what is sent in memory', async () => {
  const { createDemoConsole } = await import('../web/src/demo/engine.js');
  let time = Date.parse('2030-01-01T00:00:00Z');
  const demo = createDemoConsole({ now: () => time });
  const labels = (s) => s.nodes.map((n) => n.label);
  time += 11_000;
  const first = await demo.snapshot();
  for (const want of ['Jarvis', 'Tide Clock', 'Keep a day of forecast offline', 'Choose the sunrise colour'])
    assert.ok(labels(first).includes(want), `${want}: ${labels(first).join(' | ')}`);
  const record = await demo.send({ type: 'message', text: 'hello' });
  time += 1;
  assert.deepEqual(
    (await demo.snapshot()).sent.map((m) => m.id),
    [record.id],
  );
  const [reply] = (await demo.snapshot()).replies;
  assert.equal(reply.inReplyTo, record.id);
  assert.match(reply.text, /demo/i);
  await assert.rejects(demo.send({ type: 'nonsense' }), /unknown type/);
  assert.equal((await createDemoConsole({ now: () => time }).snapshot()).sent.length, 0);
});

test('the site is set up to be hosted as plain files with safe headers', () => {
  const site = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../vercel.json', import.meta.url)), 'utf8'));
  assert.equal(site.framework, null);
  assert.equal(site.buildCommand, 'npm run build:demo');
  assert.equal(site.outputDirectory, 'web/dist-demo');
  const headers = Object.fromEntries(site.headers[0].headers.map((h) => [h.key.toLowerCase(), h.value]));
  assert.match(headers['content-security-policy'], /default-src 'none'.*connect-src 'none'.*frame-ancestors 'none'/);
  assert.match(headers['permissions-policy'], /microphone=\(\)/);
  assert.equal(headers['x-content-type-options'], 'nosniff');
  assert.ok(headers['referrer-policy']);
});
