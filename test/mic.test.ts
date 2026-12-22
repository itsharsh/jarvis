// Run with: node --experimental-strip-types --test test/mic.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { samples } from '../dictate.mjs';
import {
  createMic,
  cutPoint,
  encodeWav,
  hasSpeech,
  MIC_BLOCKED,
  MIC_FAILED,
  MIC_MISSING,
  MIC_UNSUPPORTED,
  micProblem,
  postDictation,
  resample,
  type MicUpdate,
} from '../web/src/voice/mic.ts';

const settle = () => new Promise((r) => setImmediate(r));

function fakeBrowser({
  refuse,
  send = async () => 'typed text',
}: { refuse?: string; send?: (wav: ArrayBuffer) => Promise<string> } = {}) {
  const log = {
    paused: 0,
    resumed: 0,
    stopped: 0,
    closed: 0,
    module: '',
    sent: [] as ArrayBuffer[],
    states: [] as MicUpdate[],
    node: null as any,
  };
  const listeners = new Set<(e: any) => void>();
  const env = {
    getUserMedia: async () => {
      if (refuse) throw Object.assign(new Error('no'), { name: refuse });
      return { getTracks: () => [{ stop: () => log.stopped++ }] };
    },
    AudioContext: class {
      sampleRate = 48000;
      audioWorklet = {
        addModule: async (url: string) => {
          log.module = url;
        },
      };
      createMediaStreamSource() {
        return { connect() {} };
      }
      close() {
        log.closed++;
      }
    },
    AudioWorkletNode: class {
      port: any = {};
      constructor() {
        log.node = this;
      }
      connect() {}
    },
    synth: {
      pause: () => {
        log.paused++;
      },
      resume: () => {
        log.resumed++;
      },
    },
    keys: {
      addEventListener: (_: string, f: (e: any) => void) => {
        listeners.add(f);
      },
      removeEventListener: (_: string, f: (e: any) => void) => {
        listeners.delete(f);
      },
    },
  };
  const mic = createMic({
    env,
    onState: (s) => log.states.push(s),
    send: (wav) => {
      log.sent.push(wav);
      return send(wav);
    },
  });
  const hear = () => log.node.port.onmessage({ data: new Float32Array(48000).fill(0.1) });
  const escape = () => [...listeners].forEach((f) => f({ key: 'Escape', preventDefault() {} }));
  return { mic, log, hear, escape, listeners, env };
}

test('records, sends a WAV the server accepts, and only hands the text back', async () => {
  const { mic, log, hear, listeners } = fakeBrowser();
  await mic.toggle();
  assert.deepEqual([mic.state, log.paused, log.module], ['recording', 1, '/mic-worklet.js']);
  hear();
  assert.ok(Math.abs(log.states.at(-1)!.level! - 0.4) < 0.001);
  await mic.toggle();
  assert.equal(samples(Buffer.from(log.sent[0]))!.length, 16000 * 2);
  assert.deepEqual(log.states.at(-1), { state: 'idle', text: 'typed text' });
  assert.deepEqual([log.stopped, log.closed, listeners.size], [1, 1, 0]);
  assert.equal(log.resumed, 2); // once on load, once after recording
});

test('a recording with no words says so instead of ending in silence', async () => {
  const { mic, log, hear } = fakeBrowser({ send: async () => ' ' });
  await mic.toggle();
  hear();
  await mic.toggle();
  assert.deepEqual(log.states.at(-1), { state: 'error', reason: 'No speech was heard' });
});

test('Escape discards the recording and releases the microphone', async () => {
  const { mic, log, hear, escape } = fakeBrowser();
  await mic.start();
  hear();
  escape();
  assert.deepEqual([mic.state, log.sent.length, log.stopped], ['idle', 0, 1]);
  mic.cancel();
  await mic.stop();
});

test('cancelling while the browser is still asking releases the stream', async () => {
  const { mic, log } = fakeBrowser();
  const started = mic.start();
  await mic.stop();
  await started;
  assert.deepEqual([mic.state, log.stopped], ['idle', 1]);
});

test('stops by itself at two minutes and sends no more than that', async () => {
  const { mic, log, hear } = fakeBrowser();
  await mic.start();
  for (let i = 0; i < 121 && log.node.port.onmessage; i++) hear();
  await settle();
  assert.equal(samples(Buffer.from(log.sent[0]))!.length, 120 * 16000 * 2);
  assert.equal(mic.state, 'idle');
});

test('reports refusal, failures and an unusable page', async () => {
  for (const [name, reason] of [
    ['NotAllowedError', MIC_BLOCKED],
    ['SecurityError', MIC_BLOCKED],
    ['NotFoundError', MIC_MISSING],
    ['NotReadableError', MIC_FAILED],
  ]) {
    const { mic, log } = fakeBrowser({ refuse: name });
    await mic.start();
    assert.deepEqual(log.states.at(-1), { state: 'error', reason });
    assert.equal(log.resumed, 2);
  }
  const failing = fakeBrowser({
    send: async () => {
      throw new Error('dictation not installed');
    },
  });
  await failing.mic.start();
  await failing.mic.stop();
  assert.equal(failing.log.states.at(-1)!.reason, 'dictation not installed');
  const states: string[] = [];
  await createMic({ env: {}, onState: (s) => states.push(s.state), send: async () => '' }).start();
  assert.deepEqual(states, ['error']);
  assert.equal(micProblem(), MIC_UNSUPPORTED);
  // Each says what to do, not only what went wrong.
  assert.match(MIC_UNSUPPORTED, /Open this page in Chrome, Edge or Safari/);
  assert.match(MIC_BLOCKED, /Allow it for this page.*Privacy & Security.*or open this page in Chrome/);
  assert.match(MIC_MISSING, /Connect one/);
});

test('Escape while transcribing drops the answer', async () => {
  let answer!: (text: string) => void;
  const { mic, log, escape } = fakeBrowser({
    send: () =>
      new Promise<string>((r) => {
        answer = r;
      }),
  });
  await mic.start();
  const stopping = mic.stop();
  await mic.stop();
  escape();
  answer('late');
  await stopping;
  assert.deepEqual(log.states.at(-1), { state: 'idle' });
});

test('resampling and WAV encoding', () => {
  assert.deepEqual([...resample(Float32Array.of(1, 1, 1, 0, 0, 0), 48000)], [1, 0]);
  assert.equal(resample(new Float32Array(44100), 44100).length, 16000);
  const same = new Float32Array(3);
  assert.equal(resample(same, 16000), same);
  const view = new DataView(encodeWav(Float32Array.of(2, -2)));
  assert.deepEqual([view.getInt16(44, true), view.getInt16(46, true)], [32767, -32767]);
});

test('postDictation sends the token and surfaces the server error', async () => {
  let call: any;
  const answer =
    (ok: boolean, body: object) =>
    async (...args: any[]) => {
      call = args;
      return { ok, status: 503, json: async () => body };
    };
  const wav = new ArrayBuffer(0);
  assert.equal(await postDictation('tok', answer(true, { text: 'hi' }))(wav), 'hi');
  assert.equal(call[1].headers['x-jarvis-token'], 'tok');
  await assert.rejects(postDictation('tok', answer(false, { error: 'nope' }))(wav), /nope/);
  await assert.rejects(postDictation('tok', answer(false, {}))(wav), /503/);
});

const sound = (seconds: number, level = 0.1, rate = 48000) => new Float32Array(seconds * rate).fill(level);
const joinAudio = (...parts: Float32Array[]) => {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => (out.set(p, at), at + p.length), 0);
  return out;
};

test('a phrase is settled in the middle of a pause, or at the quietest moment when it runs long', () => {
  assert.equal(cutPoint(sound(3), 48000), 0);
  assert.equal(cutPoint(sound(3, 0), 48000), 0);
  assert.equal(cutPoint(joinAudio(sound(2), sound(0.3, 0)), 48000), 0);
  const cut = cutPoint(joinAudio(sound(2), sound(1, 0), sound(1)), 48000) / 48000;
  assert.ok(cut > 2.2 && cut < 2.8, `cut at ${cut}`);
  const long = cutPoint(joinAudio(sound(15), sound(0.1, 0), sound(10)), 48000) / 48000;
  assert.ok(Math.abs(long - 15) < 0.2, `cut at ${long}`);
  assert.equal(hasSpeech(sound(1, 0.001), 48000), false);
});

function liveMic(answer: (kind: string, seconds: number) => Promise<string>) {
  const calls: [string, number][] = [];
  const texts: [string, number][] = [];
  const whole: number[] = [];
  const browser = fakeBrowser();
  const states: MicUpdate[] = [];
  const mic = createMic({
    env: browser.env,
    onState: (s) => states.push(s),
    send: async (wav) => {
      whole.push((wav.byteLength - 44) / 32000);
      return 'whole recording';
    },
    live: () => ({
      send: (wav, kind) => {
        const seconds = (wav.byteLength - 44) / 32000;
        calls.push([kind, seconds]);
        return answer(kind, seconds);
      },
      onText: (text, heard) => texts.push([text, heard]),
    }),
  });
  const feed = (data: Float32Array) => browser.log.node.port.onmessage({ data });
  return { mic, calls, texts, whole, states, feed };
}

const tick = async (t: any, ms = 1000) => {
  await settle();
  t.mock.timers.tick(ms);
  await settle();
};

test('writes while speaking, settles at pauses and sends only the last phrase on stop', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let phrases = 0;
  const run = liveMic(async (kind) => (kind === 'draft' ? 'gue' : ['one.', 'two.'][phrases++]!));
  await run.mic.start();
  run.feed(sound(2));
  await tick(t);
  assert.deepEqual(run.texts.at(-1), ['gue', 2 * 48000]);
  run.feed(sound(1, 0));
  await tick(t);
  assert.equal(run.texts.at(-1)![0], 'one.');
  const heard = run.texts.at(-1)![1];
  run.feed(sound(1));
  await run.mic.stop();
  assert.equal(run.states.at(-1)!.text, 'one. two.');
  assert.deepEqual(run.whole, []);
  const last = run.calls.at(-1)!;
  assert.equal(last[0], 'phrase');
  assert.ok(Math.abs(last[1] - (4 - heard / 48000)) < 0.01, 'only the audio after the pause');
});

test('words the person took over are not written again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const run = liveMic(async (kind, seconds) => `${Math.round(seconds)}s`);
  await run.mic.start();
  run.feed(sound(3));
  await tick(t);
  run.mic.commit(run.texts.at(-1)![1]);
  run.feed(sound(1));
  await run.mic.stop();
  assert.equal(run.states.at(-1)!.text, '1s');
});

test('when live text fails it says so once and stop writes the whole recording', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const run = liveMic(async () => {
    throw Object.assign(new Error('no server'), { status: 503 });
  });
  await run.mic.start();
  await settle();
  assert.match(run.states.at(-1)!.notice!, /Live text is not working/);
  run.feed(sound(2));
  await tick(t);
  await run.mic.stop();
  assert.equal(run.calls.length, 1);
  assert.deepEqual([run.whole, run.states.at(-1)!.text], [[2], 'whole recording']);
});

test('a busy server is only skipped', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let busy = true;
  const run = liveMic(async () => {
    if (busy) throw Object.assign(new Error('busy'), { status: 429 });
    return 'ok';
  });
  await run.mic.start();
  await settle();
  busy = false;
  run.feed(sound(2));
  await tick(t);
  assert.equal(run.texts.at(-1)![0], 'ok');
  run.mic.cancel();
});
