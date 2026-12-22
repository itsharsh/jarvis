// Hands-free listening for a conversation: the mic stays open, and each thing said is handed on as
// text once a pause follows it. It never sends anything itself.
/* eslint-disable @typescript-eslint/no-explicit-any -- the browser audio parts are loose on purpose, so tests can pass small fakes */
import { encodeWav, micProblem, resample, type LiveKind, type MicEnv } from './mic';
import { FRAME_SECONDS as DETECTED_SECONDS, interrupts, isSpeech } from './speech';
import { afterTail, ONSET_SILENCE_SECONDS, TAIL_SECONDS } from './turns';

const FRAME_SECONDS = 0.03;
const QUIET = 0.01; // RMS below this is never speech
const VOICED_FRAMES = 5; // about 0.15 s of voice: a click or a knock is shorter
const DETECTED_SAMPLES = 512; // what the detector takes at a time, at 16 kHz
const DETECTED_RATE = 16_000;
const MOST_WAITING = 94; // about 3 s of sound the detector has not looked at yet: it cannot keep up
const PREROLL_SECONDS = 0.5; // kept from before the voice is noticed, so its start is not cut off
const LONGEST_LEAD_SECONDS = 3; // and at most this much more when short sounds came before it
const EARLY_SECONDS = 0.5; // silence after which the text is fetched, ahead of the end of the pause
export const PAUSE_SECONDS = 1.1;
// The detector is not fooled by a soft word or by noise, so it can wait less and still not cut anyone off.
const DETECTED_EARLY_SECONDS = 0.3;
export const DETECTED_PAUSE_SECONDS = 0.8;
const LONGEST_SECONDS = 45;
const DRAFT_SECONDS = 1;

export const NO_DETECTOR =
  'Voice detection is not working, so Jarvis goes by loudness: speak in a quiet place, and click to interrupt.';

/** Tells speech from other sounds, on this computer. */
export interface Detector {
  /** How likely it is, 0 to 1, that the next 512 samples at 16 kHz are speech. */
  speech(frame: Float32Array): Promise<number>;
  /** Forgets what came before. */
  reset(): void;
  release(): void;
}

export interface ListenEvents {
  /** The person started or stopped speaking. */
  hearing(on: boolean): void;
  /** Someone talks over Jarvis. What they say is not kept: it is up to the listener's owner to stop Jarvis. */
  interrupted(): void;
  /** Someone began to speak before they could be heard, so it is lost until they pause; false once they have. */
  waiting(on: boolean): void;
  /** The words so far, while they are speaking. */
  words(text: string): void;
  /** One finished utterance. Resolves with its text, or rejects with a readable Error. */
  utterance(text: Promise<string>): void;
  /** This computer cannot turn speech into text. `reason` says what is missing and what to do. */
  unusable(reason: string): void;
  /** Something to tell the person while listening goes on. */
  notice(text: string): void;
}

export interface ListenOptions {
  send: (wav: ArrayBuffer, kind?: LiveKind) => Promise<string>;
  events: ListenEvents;
  /** Loaded once the mic is on. Without it, or when it fails, loudness decides. */
  detector?: () => Promise<Detector>;
  env?: MicEnv;
}

export interface Listener {
  /** Call from a click. Rejects with a readable Error when the microphone cannot be used. */
  start(): Promise<void>;
  /** Releases the microphone at once. Nothing is reported afterwards. */
  stop(): void;
  /**
   * While on, for TAIL_SECONDS after, and then until there is a silence, what the microphone picks up is thrown
   * away: Jarvis is speaking.
   * With `interruptible`, someone clearly talking over it is still noticed. That needs the detector.
   */
  mute(on: boolean, interruptible?: boolean): void;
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

export function createListener({ send, events, detector: load, env = browser() }: ListenOptions): Listener {
  const { getUserMedia, AudioContext, AudioWorkletNode, workletUrl = '/mic-worklet.js' } = env;
  let stopped = false;
  let muted = false;
  let interruptible = false;
  let deaf = 0; // samples still to ignore
  let unsettled = false; // Jarvis was heard, and no silence has followed yet
  let told = false; // that someone must pause first
  let stream: any;
  let context: any;
  let node: any;
  let rate = 16_000;
  let live = true; // the quick transcriber; false after it failed once
  let queue: Promise<unknown> = Promise.resolve(); // one request at a time
  let asking = 0;
  let detector: Detector | null = null;
  let judging: Promise<unknown> = Promise.resolve(); // the detector takes one frame at a time, in order
  let waiting = 0;
  let chances: number[] = []; // the detector's latest answers while Jarvis speaks

  let blocks: Float32Array[] = [];
  let length = 0;
  const frame: number[] = [];
  let peak = 0;
  let voiced = 0;
  let silence = 0; // seconds since the last voiced frame
  let lead = 0; // seconds since the first voiced frame that no whole pause has followed
  let era = 0; // the detector's answers about sound from an earlier one are dropped
  let hearing = false;
  let drafted = 0;
  let early: Promise<string> | null = null; // the text asked for during the pause

  const release = () => {
    detector?.release();
    detector = null;
    if (node) node.port.onmessage = null;
    stream?.getTracks().forEach((t: any) => t.stop());
    context?.close();
    node = stream = context = undefined;
  };

  function reset() {
    era++;
    unsettled = false;
    tell(false);
    chances = [];
    frame.length = 0;
    begin();
  }

  function tell(waiting: boolean) {
    if (told === waiting) return;
    told = waiting;
    events.waiting(waiting);
  }

  /** Listens for something new, which starts with `sound`. */
  function begin(sound = new Float32Array()) {
    blocks = [sound]; // a new list: guesses at the words of the old one are dropped
    length = sound.length;
    peak = voiced = silence = lead = drafted = 0;
    early = null;
    if (hearing) {
      hearing = false;
      events.hearing(false);
    }
  }

  const frameSize = () =>
    detector ? Math.ceil((rate * DETECTED_SAMPLES) / DETECTED_RATE) : Math.round(rate * FRAME_SECONDS);

  function recorded(): Float32Array {
    const all = new Float32Array(length);
    let at = 0;
    for (const block of blocks) {
      all.set(block, at);
      at += block.length;
    }
    return all;
  }

  /** Where the sound starts that the detector has not judged yet. It may be the start of the next thing said. */
  const judged = () => length - (detector ? Math.min(length, waiting * frameSize() + frame.length) : 0);
  const audio = () => encodeWav(resample(recorded().subarray(0, judged()), rate));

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
    events.utterance(text);
    begin(recorded().slice(judged()));
  }

  function hear() {
    hearing = true;
    events.hearing(true);
  }

  const pause = () => (detector ? DETECTED_PAUSE_SECONDS : PAUSE_SECONDS);

  /** One frame was speech, or was not. */
  function step(speech: boolean, seconds: number) {
    if (speech) {
      voiced++;
      silence = 0;
      early = null; // they carried on
    } else silence += seconds;
    if (unsettled) {
      if (voiced >= VOICED_FRAMES) tell(true);
      if (silence < ONSET_SILENCE_SECONDS) return;
      unsettled = false;
      begin(recorded().slice(judged()));
      return tell(false);
    }
    if (hearing) return;
    if (silence >= pause()) lead = 0;
    else if (speech || lead) lead += seconds;
    if (voiced >= VOICED_FRAMES) hear();
    else if (silence > 0.3) voiced = peak = 0;
  }

  function level(value: number) {
    const loud = value > Math.max(QUIET, peak * 0.1);
    if (loud) peak = Math.max(peak, value);
    step(loud, FRAME_SECONDS);
  }

  /** From here on loudness decides. */
  function lose() {
    detector?.release();
    detector = null;
    frame.length = 0;
    if (!stopped) events.notice(NO_DETECTOR);
  }

  function judge(sound: Float32Array) {
    const mine = era;
    const asked = detector;
    if (++waiting > MOST_WAITING) return lose();
    judging = judging
      .then(() => (detector === asked ? asked?.speech(sound) : undefined))
      .then(
        (chance) => {
          waiting--;
          if (chance === undefined || stopped || detector !== asked || mine !== era) return;
          if (!muted) {
            step(isSpeech(chance, unsettled || voiced > 0), DETECTED_SECONDS);
            return decide();
          }
          chances = [...chances.slice(-20), chance];
          if (!interrupts(chances)) return;
          chances = [];
          events.interrupted();
        },
        () => {
          waiting--;
          if (detector && detector === asked) lose();
        },
      );
  }

  /** Sends what is due: the finished utterance, its text ahead of time, or a guess at the words so far. */
  function decide() {
    if (!hearing) {
      const before = unsettled ? 0 : PREROLL_SECONDS + Math.min(lead, LONGEST_LEAD_SECONDS);
      const kept = before * rate + length - judged(); // what is not judged yet may be speech too
      while (length - (blocks[0]?.length ?? 0) > kept) length -= blocks.shift()?.length ?? 0;
      return;
    }
    const soon = detector ? DETECTED_EARLY_SECONDS : EARLY_SECONDS;
    if (silence >= pause() || length >= LONGEST_SECONDS * rate) return finish();
    if (silence >= soon) {
      if (!early) {
        early = request(audio(), 'phrase');
        early.catch(() => {}); // reported by whoever is given it
      }
    } else if (silence === 0 && live && !asking && length - drafted >= DRAFT_SECONDS * rate) {
      // Not in a silence: the text for the end of it would have to wait for this guess.
      drafted = length;
      const mine = blocks;
      void request(audio(), 'draft').then((text) => {
        if (!stopped && mine === blocks && text) events.words(text);
      });
    }
  }

  function take(data: Float32Array) {
    if (stopped || (muted && !(interruptible && detector))) return;
    [data, deaf] = afterTail(data, deaf);
    if (!data.length) return;
    if (!muted) {
      blocks.push(data); // while muted it is only judged, never kept
      length += data.length;
    }
    for (const sample of data) {
      frame.push(sample);
      const size = frameSize();
      if (frame.length < size) continue;
      if (detector) judge(resample(Float32Array.from(frame), rate).slice(0, DETECTED_SAMPLES));
      else level(Math.sqrt(frame.reduce((sum, s) => sum + s * s, 0) / size));
      frame.length = 0;
    }
    if (!muted && (!detector || !hearing)) decide();
  }

  async function detect() {
    try {
      const loaded = await load?.();
      if (!loaded) return;
      if (stopped) return loaded.release();
      detector = loaded;
      frame.length = 0;
    } catch {
      lose();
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
        void detect();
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
    mute(on, overJarvis = false) {
      if (on !== muted) {
        reset();
        detector?.reset();
        deaf = on ? 0 : Math.round(TAIL_SECONDS * rate);
        unsettled = !on;
      }
      muted = on;
      interruptible = overJarvis;
    },
  };
}
