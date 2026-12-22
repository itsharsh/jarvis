import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chunks, createVoice, pickVoice, speakable } from '../web/src/voice/voice.js';

const v = (name, lang, localService = true) => ({ name, lang, localService });

class Utterance {
  constructor(text) {
    this.text = text;
  }
}
function fakeSynth(voices) {
  const spoken = [];
  const listeners = new Set();
  return {
    spoken,
    listeners,
    cancelled: 0,
    getVoices: () => voices,
    speak(u) {
      spoken.push(u);
    },
    cancel() {
      this.cancelled++;
    },
    addEventListener: (_, f) => listeners.add(f),
    removeEventListener: (_, f) => listeners.delete(f),
    load(next) {
      voices = next;
      for (const f of listeners) f();
    },
  };
}
const setup = (voices = [v('Rishi', 'en-IN')]) => {
  const synth = fakeSynth(voices);
  const states = [];
  const voice = createVoice({ synth, Utterance, onState: (s) => states.push(s.state) });
  return { synth, voice, states, said: () => synth.spoken.map((u) => u.text) };
};

test('uses only on-device voices: en-IN, then en-GB, then any English', () => {
  const all = [v('cloud', 'en-IN', false), v('fr', 'fr-FR'), v('us', 'en-US'), v('gb', 'en-GB'), v('in', 'en_IN')];
  assert.equal(pickVoice(all).name, 'in');
  assert.equal(pickVoice(all.slice(0, 4)).name, 'gb');
  assert.equal(pickVoice(all.slice(0, 3)).name, 'us');
  assert.equal(pickVoice([all[0], all[1], { name: 'unknown', lang: 'en-US' }]), null);
});

test('stays silent and reports it when there is no local voice', () => {
  const { voice, states, said } = setup([v('cloud', 'en-US', false)]);
  voice.start('Hello.');
  voice.say('More.');
  assert.deepEqual([said(), states], [[], ['unavailable']]);
});

test('speaks once the voice list arrives', () => {
  const { synth, voice, said } = setup([]);
  voice.start('Hello.');
  synth.load([v('Rishi', 'en-IN')]);
  assert.deepEqual(said(), ['Hello.']);
});

test('is off until started, speaks in order, and stop cancels and clears', () => {
  const { synth, voice, states, said } = setup();
  voice.say('Ignored.');
  assert.deepEqual([voice.on, said()], [false, []]);
  voice.start('Brief one. Brief two.');
  voice.start('Again.');
  voice.say('Reply.');
  assert.deepEqual(said(), ['Brief one.']);
  assert.equal(synth.spoken[0].voice.name, 'Rishi');
  synth.spoken[0].onend();
  synth.spoken[1].onerror();
  assert.deepEqual(said(), ['Brief one.', 'Brief two.', 'Reply.']);
  synth.spoken[2].onend();
  voice.say('Long one. Long two.');
  const cancelled = synth.cancelled;
  voice.stop();
  voice.stop();
  synth.spoken[3].onend(); // late event from the cancelled utterance
  assert.equal(synth.cancelled, cancelled + 1);
  assert.equal(said().length, 4);
  assert.equal(synth.listeners.size, 0);
  assert.equal(states.at(-1), 'off');
  voice.start();
  assert.equal(said().length, 4);
});

test('reports a browser with no speech support', () => {
  const states = [];
  const voice = createVoice({ synth: null, Utterance: null, onState: (s) => states.push(s) });
  voice.start('Hi.');
  voice.say('Hi.');
  voice.stop();
  assert.deepEqual(
    states.map((s) => s.state),
    ['unavailable', 'off'],
  );
});

test('long text is split into short utterances without losing words', () => {
  const text = `${'word '.repeat(90).trim()}. Short.`;
  const parts = chunks(text);
  assert.ok(parts.every((p) => p.length <= 200));
  assert.equal(parts.join(' '), text);
  assert.deepEqual(chunks(''), []);
});

test('drops code, tables, URLs, paths, hashes and markdown, keeping link labels', () => {
  const text = [
    '## **Done**',
    '',
    '```js',
    'const hidden = 1;',
    '```',
    '| a | b |',
    '|---|---|',
    '| cell | cell |',
    '',
    'a | b',
    '--|--',
    'c | d',
    '',
    '- See [the pull request](https://example.com/x/1) at https://example.com/y',
    '1. Edited `src/app/main.ts` and /usr/local/bin/tool in commit 3f9a2bc.',
    '',
    '    indented_code()',
    '',
    '> CI/CD and/or `npm test` passed, _really_',
  ].join('\n');
  assert.equal(
    speakable(text),
    'Done. See the pull request at. Edited and in commit. CI/CD and/or npm test passed, really.',
  );
  assert.equal(speakable('```\nstays silent'), '');
  assert.equal(speakable(undefined), '');
});

test('caps at a sentence and says the rest is on screen', () => {
  const sentence = 'One two three four five six seven eight nine ten.';
  assert.equal(
    speakable(Array(10).fill(sentence).join(' ')),
    `${Array(6).fill(sentence).join(' ')} The rest is on screen.`,
  );
  assert.equal(speakable(`${'word '.repeat(100)}end.`), `${'word '.repeat(60).trim()}. The rest is on screen.`);
});

test('never speaks secrets or email addresses', () => {
  const made = (...p) => p.join(''); // built at run time so secret scanners stay quiet
  for (const value of [
    'Mail someone@example.com today.',
    made('Key ', 'AKIA', 'ABCDEFGHIJKLMNOP'),
    made('Use gl', 'pat-', 'abcdefghij1234567890'),
    'password: hunter22',
    made('Value Zq8rT2', 'mNp4Lk9Wv3Xy7Bc1Df5Gh'),
    'Card 4111 1111 1111 1111.',
    'Open postgres://admin:pw@db.internal/x',
  ])
    assert.equal(speakable(value), 'Part of this reply looks sensitive, so please read it on screen.', value);
  assert.equal(speakable('The token expiry is fixed.'), 'The token expiry is fixed.');
});
