import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chunks, createVoice, NO_NATURAL, pickVoice, pieces, speakable } from '../web/src/voice/voice.js';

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

// ---- the natural voice ----

function withNatural({ voices = [v('Rishi', 'en-IN')], make } = {}) {
  const synth = fakeSynth(voices);
  const engines = [];
  const updates = [];
  const set = { wanted: true };
  const natural = (lost, audible) => {
    const engine = { said: [], ready: [], hushed: 0, closed: false, lost, audible };
    engine.speak = (text, done) => engine.said.push(text) && (engine.done = done);
    engine.prepare = (text) => engine.ready.push(text);
    engine.hush = () => engine.hushed++;
    engine.close = () => (engine.closed = true);
    engines.push(engine);
    return engine;
  };
  const voice = createVoice({
    synth,
    Utterance,
    natural: make ?? natural,
    wantsNatural: () => set.wanted,
    onState: (u) => updates.push(u),
  });
  return { synth, voice, engines, updates, set, said: () => synth.spoken.map((u) => u.text) };
}

test('the natural voice speaks in order, is given the next sentence early, and can be interrupted', () => {
  const { voice, engines, updates, said } = withNatural();
  voice.say('Ignored.');
  assert.equal(engines.length, 0); // nothing is loaded before the click
  voice.start();
  const [engine] = engines;
  voice.say('One. Two.');
  assert.deepEqual([engine.said, engine.ready.at(-1)], [['One.'], 'Two.']);
  assert.deepEqual([updates.at(-1).state, updates.at(-1).interruptible], ['speaking', true]);
  engine.done();
  voice.say('Three.');
  assert.deepEqual([engine.said, engine.ready.at(-1)], [['One.', 'Two.'], 'Three.']);
  voice.hush();
  assert.deepEqual([engine.hushed, updates.at(-1).state, voice.on], [1, 'idle', true]);
  engine.done(); // late
  assert.deepEqual(engine.said, ['One.', 'Two.']);
  voice.say('Four.');
  assert.equal(engine.said.at(-1), 'Four.');
  voice.stop();
  assert.equal(engine.closed, true);
  assert.deepEqual(said(), []);
});

test('says when the natural voice sounds, also after hush until it has ended', () => {
  const { voice, engines, updates } = withNatural();
  const now = () => [updates.at(-1).state, updates.at(-1).audible];
  voice.start('One. Two.');
  assert.deepEqual(now(), ['speaking', undefined]); // still being made
  engines[0].audible(true);
  assert.deepEqual(now(), ['speaking', true]);
  voice.hush();
  assert.deepEqual(now(), ['idle', true]);
  engines[0].audible(false);
  assert.deepEqual(now(), ['idle', undefined]);
});

test('the natural voice gets everything still to say at once, in pieces short enough to start quickly', () => {
  const { voice, engines } = withNatural();
  voice.start();
  voice.say('One. Two. Three. Four.');
  assert.deepEqual(engines[0].ready, ['Two.', 'Three.', 'Four.']);

  const long = `${'word '.repeat(11).trim()}, ${'more '.repeat(12).trim()}, short, ${'last '.repeat(30).trim()}.`;
  const parts = pieces(`Fine. ${long}`);
  assert.ok(parts.every((p) => p.length <= 60));
  assert.equal(parts.join(' '), `Fine. ${long}`);
  assert.deepEqual(parts.slice(0, 2), ['Fine.', `${'word '.repeat(11).trim()},`]); // at a comma when there is one
});

test('hush also stops the system voice, which is not interruptible by speaking', () => {
  const { synth, voice } = setup();
  voice.start('One. Two.');
  const { cancelled } = synth;
  voice.hush();
  synth.spoken[0].onend();
  assert.deepEqual([synth.cancelled, synth.spoken.length, voice.on], [cancelled + 1, 1, true]);
});

test('the system voice takes over, from the same sentence, when the natural one fails', () => {
  const { voice, engines, updates, said } = withNatural();
  voice.start('One. Two.');
  engines[0].lost();
  assert.equal(engines[0].closed, true);
  assert.deepEqual(said(), ['One.']);
  assert.equal(updates.filter((u) => u.notice === NO_NATURAL).length, 1);
  assert.equal(updates.at(-1).interruptible, undefined);
  voice.stop();
  voice.start(); // the next conversation tries again
  assert.equal(engines.length, 2);

  const thrown = withNatural({
    make: () => {
      throw new Error('no workers here');
    },
  });
  thrown.voice.start('One.');
  assert.deepEqual(thrown.said(), ['One.']);
  assert.ok(thrown.updates.some((u) => u.notice === NO_NATURAL));

  const silent = withNatural({ voices: [] });
  silent.voice.start('One.');
  assert.equal(silent.updates.at(-1).state, 'speaking'); // the natural voice needs no system voice
  silent.engines[0].lost();
  assert.equal(silent.updates.at(-1).state, 'unavailable');
});

test('the choice of voice takes effect at once, without losing the sentence', () => {
  const { synth, voice, engines, set, said } = withNatural();
  set.wanted = false;
  voice.start('One. Two.');
  assert.deepEqual([engines.length, said()], [0, ['One.']]);
  set.wanted = true;
  const { cancelled } = synth;
  voice.choose();
  assert.equal(synth.cancelled, cancelled + 1);
  assert.deepEqual(engines[0].said, ['One.']);
  set.wanted = false;
  voice.choose();
  assert.deepEqual([engines[0].closed, said()], [true, ['One.', 'One.']]);
  voice.stop();
  set.wanted = true;
  voice.choose(); // off: nothing is loaded
  assert.equal(engines.length, 1);
});

test('what is left to say is cut shorter when the natural voice takes over in the middle', () => {
  const { voice, engines, set } = withNatural();
  const long = (from) => `${Array.from({ length: 28 }, (_, i) => `word${from + i}`).join(' ')}.`; // under 200 characters
  const text = `${long(10)} ${long(50)}`;
  set.wanted = false;
  voice.start(text);
  set.wanted = true;
  voice.choose();
  const given = [...new Set([...engines[0].said, ...engines[0].ready])];
  assert.ok(given.every((part) => part.length <= 60));
  assert.equal(given.join(' '), text);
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
