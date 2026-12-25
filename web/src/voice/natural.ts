// The natural voice as an engine for voice.js: a worker makes the sound, and the page plays it itself.
// The browser knows the sound a page plays and subtracts it from the microphone, which is what lets
// someone talk over it.
import type { VoiceEngine } from './voice.js';

/**
 * How long loading may take, and then making a sentence that is due, before the system voice takes over.
 * The longest piece voice.js gives took up to 4.9 s on a busy laptop.
 */
export const SLOW_MS = 8_000;
const RATE = 24_000; // what Kokoro makes

export type ToWorker = { text: string };
export type FromWorker = { ready: true } | { failed: string } | { sound: Float32Array };

interface Parts {
  worker?: () => Pick<Worker, 'onmessage' | 'onerror' | 'postMessage' | 'terminate'>;
  context?: () => AudioContext;
}

const spawn = () => new Worker(new URL('./natural.worker.ts', import.meta.url), { type: 'module' });

/**
 * Call from a click, or the browser will not play the sound. `lost` is called once, when it cannot go on.
 * `audible` is told when sound begins and when it has really ended, which is a moment after `hush`.
 */
export function createNatural(
  lost: () => void,
  audible: (on: boolean) => void = () => {},
  { worker: start = spawn, context: open = () => new AudioContext() }: Parts = {},
): VoiceEngine {
  const context = open();
  let worker: ReturnType<typeof start>;
  try {
    worker = start();
  } catch (e) {
    void context.close();
    throw e;
  }
  let closed = false;
  let ready = false;
  let making = false;
  let wanted: { text: string; give: (sound: Float32Array) => void }[] = [];
  let made = new Map<string, Promise<Float32Array>>();
  let give: ((sound: Float32Array) => void) | null = null;
  let source: AudioBufferSourceNode | null = null;
  const sounding = new Set<AudioBufferSourceNode>(); // also those told to stop that have not ended yet
  let turn = 0;
  let slow: ReturnType<typeof setTimeout> | undefined; // set while a sentence is due and not heard yet

  const running = context.resume();
  running.catch(() => {}); // the wait below runs out

  function lose() {
    if (closed) return;
    close();
    lost();
  }

  function hurry() {
    clearTimeout(slow);
    slow = setTimeout(lose, SLOW_MS);
  }

  function calm() {
    clearTimeout(slow);
    slow = undefined;
  }

  // The worker is given one sentence at a time, so an interruption leaves at most one to finish.
  function make() {
    if (!ready || making) return;
    const job = wanted.shift();
    if (!job) return;
    making = true;
    give = job.give;
    if (slow !== undefined) hurry();
    worker.postMessage({ text: job.text } satisfies ToWorker);
  }

  function ask(text: string): Promise<Float32Array> {
    const there = made.get(text);
    if (there) return there;
    const sound = new Promise<Float32Array>((resolve) => wanted.push({ text, give: resolve }));
    made.set(text, sound);
    make();
    return sound;
  }

  function hush() {
    turn++;
    calm();
    source?.stop();
    source = null;
    wanted = [];
    made = new Map();
  }

  function ended(which: AudioBufferSourceNode) {
    if (sounding.delete(which) && !sounding.size) audible(false);
  }

  function close() {
    if (closed) return;
    closed = true;
    hush();
    worker.terminate();
    void context.close();
    for (const each of [...sounding]) ended(each); // a closed context may not say so
  }

  worker.onerror = lose;
  worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
    if (closed) return;
    if ('failed' in data) return lose();
    if ('ready' in data) ready = true;
    else {
      making = false;
      give?.(data.sound);
    }
    make();
  };

  return {
    speak(text, done) {
      const mine = ++turn;
      hurry();
      void Promise.all([ask(text), running]).then(([sound]) => {
        if (mine !== turn) return;
        calm();
        made.delete(text);
        const buffer = context.createBuffer(1, sound.length, RATE);
        buffer.copyToChannel(sound as Float32Array<ArrayBuffer>, 0);
        const playing = (source = context.createBufferSource());
        playing.buffer = buffer;
        playing.connect(context.destination);
        playing.onended = () => {
          ended(playing);
          if (mine === turn) done();
        };
        sounding.add(playing);
        audible(true);
        playing.start();
      });
    },
    prepare: (text) => void ask(text),
    hush,
    close,
  };
}
