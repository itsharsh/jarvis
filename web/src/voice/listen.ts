// Hands-free listening for a conversation: the mic stays open, and each thing said is handed on as
// text once a pause follows it. It never sends anything itself.
/* eslint-disable @typescript-eslint/no-explicit-any -- the browser audio parts are loose on purpose, so tests can pass small fakes */
import { encodeWav, micProblem, resample, type LiveKind, type MicEnv } from './mic';

const FRAME_SECONDS = 0.03;
const QUIET = 0.01; // RMS below this is never speech
const VOICED_FRAMES = 5; // about 0.15 s of voice: a click or a knock is shorter
const PREROLL_SECONDS = 0.5; // kept from before the voice is noticed, so its start is not cut off
const EARLY_SECONDS = 0.5; // silence after which the text is fetched, ahead of the end of the pause
export const PAUSE_SECONDS = 1.1;
const LONGEST_SECONDS = 45;
const DRAFT_SECONDS = 1;
const ECHO_SECONDS = 0.3; // still ignored after Jarvis stops, while the room rings

export interface ListenEvents {
  /** The person started or stopped speaking. */
  hearing(on: boolean): void;
  /** The words so far, while they are speaking. */
  words(text: string): void;
  /** One finished utterance. Resolves with its text, or rejects with a readable Error. */
  utterance(text: Promise<string>): void;
  /** This computer cannot turn speech into text. `reason` says what is missing and what to do. */
  unusable(reason: string): void;
}

export interface ListenOptions {
  send: (wav: ArrayBuffer, kind?: LiveKind) => Promise<string>;
  events: ListenEvents;
  env?: MicEnv;
}

export interface Listener {
  /** Call from a click. Rejects with a readable Error when the microphone cannot be used. */
  start(): Promise<void>;
  /** Releases the microphone at once. Nothing is reported afterwards. */
  stop(): void;
  /** While on, what the microphone picks up is thrown away: Jarvis is speaking. */
  mute(on: boolean): void;
}

function browser(): MicEnv {
  const g = globalThis as any;
  const media = g.navigator?.mediaDevices;
  return {
    getUserMedia: media?.getUserMedia?.bind(media),
    AudioContext: g.AudioContext,
    AudioWorkletNode: g.AudioWorkletNode,
  };
}

export function createListener({ send, events, env = browser() }: ListenOptions): Listener {
  const { getUserMedia, AudioContext, AudioWorkletNode, workletUrl = '/mic-worklet.js' } = env;
  let stopped = false;
  let muted = false;
  let deaf = 0; // samples still to ignore
  let stream: any;
  let context: any;
  let node: any;
  let rate = 16_000;
  let live = true; // the quick transcriber; false after it failed once
  let queue: Promise<unknown> = Promise.resolve(); // one request at a time
  let asking = 0;

  let blocks: Float32Array[] = [];
  let length = 0;
  const frame: number[] = [];
  let peak = 0;
  let voiced = 0;
  let silence = 0; // seconds since the last voiced frame
  let hearing = false;
  let drafted = 0;
  let early: Promise<string> | null = null; // the text asked for during the pause

  const release = () => {
    if (node) node.port.onmessage = null;
    stream?.getTracks().forEach((t: any) => t.stop());
    context?.close();
    node = stream = context = undefined;
  };

  function reset() {
    blocks = [];
    length = frame.length = peak = voiced = silence = drafted = 0;
    early = null;
    if (hearing) {
      hearing = false;
      events.hearing(false);
    }
  }

  function audio(): ArrayBuffer {
    const all = new Float32Array(length);
    let at = 0;
    for (const block of blocks) {
      all.set(block, at);
      at += block.length;
    }
    return encodeWav(resample(all, rate));
  }

  function request(wav: ArrayBuffer, kind: LiveKind): Promise<string> {
    asking++;
    const result = queue.then(async () => {
      if (live) {
        try {
          return (await send(wav, kind)).trim();
        } catch (e: any) {
          if (kind === 'draft') return '';
          if (e.status !== 429) live = false;
        }
      }
      return kind === 'draft' ? '' : (await send(wav)).trim();
    });
    queue = result.catch(() => '').finally(() => asking--);
    return result;
  }

  /**
   * A moment of silence loads the model now, so the first words are not kept waiting. It also finds out
   * at once whether speech can be turned into text here: 503 means a program or the model is missing,
   * 403 that the page is older than the server and must be reloaded.
   */
  function warm() {
    const quiet = encodeWav(new Float32Array(1600));
    const refused = (e: any) => e.status === 503 || e.status === 403;
    asking++;
    queue = queue
      .then(() => send(quiet, 'draft'))
      .catch((e: any) => {
        if (!refused(e)) return; // busy or a hiccup: the first words will tell
        if (e.status === 503) live = false; // perhaps only the quick transcriber is missing
        return send(quiet).catch((again: any) => {
          if (refused(again) && !stopped) events.unusable(again.message);
        });
      })
      .finally(() => asking--);
  }

  function finish() {
    const text = early ?? request(audio(), 'phrase');
    early = null;
    events.utterance(text);
    reset();
  }

  function level(value: number) {
    const loud = value > Math.max(QUIET, peak * 0.1);
    if (loud) {
      peak = Math.max(peak, value);
      voiced++;
      silence = 0;
      early = null; // they carried on
    } else silence += FRAME_SECONDS;
    if (!hearing) {
      if (voiced >= VOICED_FRAMES) {
        hearing = true;
        events.hearing(true);
      } else if (silence > 0.3) voiced = peak = 0;
    }
  }

  function take(data: Float32Array) {
    if (stopped || muted) return;
    if (deaf > 0) {
      deaf -= data.length;
      return;
    }
    blocks.push(data);
    length += data.length;
    const size = Math.round(rate * FRAME_SECONDS);
    for (const sample of data) {
      frame.push(sample);
      if (frame.length === size) {
        level(Math.sqrt(frame.reduce((sum, s) => sum + s * s, 0) / size));
        frame.length = 0;
      }
    }
    if (!hearing) {
      while (length - (blocks[0]?.length ?? 0) > PREROLL_SECONDS * rate) length -= blocks.shift()?.length ?? 0;
      return;
    }
    if (silence >= PAUSE_SECONDS || length >= LONGEST_SECONDS * rate) return finish();
    if (silence >= EARLY_SECONDS) {
      if (!early) {
        early = request(audio(), 'phrase');
        early.catch(() => {}); // reported by whoever is given it
      }
    } else if (live && !asking && length - drafted >= DRAFT_SECONDS * rate) {
      drafted = length;
      const mine = blocks;
      void request(audio(), 'draft').then((text) => {
        if (!stopped && mine === blocks && text) events.words(text);
      });
    }
  }

  return {
    async start() {
      if (!getUserMedia || !AudioContext || !AudioWorkletNode) throw new Error(micProblem());
      try {
        context = new AudioContext(); // created inside the click, or Safari keeps it suspended
        const got = await getUserMedia({
          audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
        });
        if (stopped) return got.getTracks().forEach((t: any) => t.stop());
        stream = got;
        await context.resume?.();
        await context.audioWorklet.addModule(workletUrl);
        if (stopped) return;
        rate = context.sampleRate;
        node = new AudioWorkletNode(context, 'jarvis-capture');
        node.port.onmessage = ({ data }: { data: Float32Array }) => take(data);
        context.createMediaStreamSource(stream).connect(node);
        node.connect(context.destination); // the worklet writes no output, so this stays silent
        warm();
      } catch (e: any) {
        release();
        if (stopped) return;
        throw new Error(micProblem(e));
      }
    },
    stop() {
      stopped = true;
      release();
    },
    mute(on) {
      if (on && !muted) reset();
      if (!on && muted) deaf = ECHO_SECONDS * rate;
      muted = on;
    },
  };
}
