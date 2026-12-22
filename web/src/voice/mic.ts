// The mic button: records in the page, sends a 16 kHz WAV to this computer's server, hands back text.
// With `live`, it also hands back the words while you speak: the phrase being said is sent again about
// every second, and is settled (never changed again) at the next pause.
// The text is only returned to the caller; nothing here sends it on.
/* eslint-disable @typescript-eslint/no-explicit-any -- the browser audio parts are loose on purpose, so tests can pass small fakes */
const RATE = 16_000;
const MAX_SECONDS = 120;
const EVERY_MS = 1000;
const FRAME_SECONDS = 0.03;
const PAUSE_SECONDS = 0.6;
const LONGEST_PHRASE_SECONDS = 20;
const QUIET = 0.01; // RMS below this is never speech
/** Why the microphone cannot be used, each with what to do about it. */
export const MIC_UNSUPPORTED =
  'This browser cannot use the microphone on this page. Open this page in Chrome, Edge or Safari on this computer.';
export const MIC_BLOCKED =
  'The microphone is blocked. Allow it for this page in the address bar, and for this browser in System Settings, Privacy & Security, Microphone; or open this page in Chrome.';
export const MIC_MISSING = 'No microphone was found. Connect one, then try again.';
export const MIC_FAILED = 'Could not start the microphone. Close other apps that are using it, then try again.';

/** The message for a failed start. No error means the browser has no microphone API for this page. */
export const micProblem = (error?: { name?: string }): string =>
  !error
    ? MIC_UNSUPPORTED
    : error.name === 'NotAllowedError' || error.name === 'SecurityError'
      ? MIC_BLOCKED
      : error.name === 'NotFoundError'
        ? MIC_MISSING
        : MIC_FAILED;

const LIVE_LOST = 'Live text is not working. The words appear when you stop.';

export type MicState = 'idle' | 'starting' | 'recording' | 'transcribing' | 'error';

export interface MicUpdate {
  state: MicState;
  /** 0 to 1, while recording. */
  level?: number;
  /** The transcript, once, together with 'idle'. */
  text?: string;
  /** Why, together with 'error'. */
  reason?: string;
  /** Said while the mic stays on: live text failed. */
  notice?: string;
}

/** A `draft` is a quick guess at a phrase still being spoken; a `phrase` is finished. */
export type LiveKind = 'draft' | 'phrase';

export interface Live {
  send: (wav: ArrayBuffer, kind: LiveKind) => Promise<string>;
  /** Everything said so far. `heard` marks how far into the recording it reaches, for `commit`. */
  onText: (text: string, heard: number) => void;
}

/** The parts of the browser the mic uses, so tests and hooks can replace them. */
export interface MicEnv {
  getUserMedia?: (constraints: object) => Promise<any>;
  AudioContext?: new () => any;
  AudioWorkletNode?: new (context: any, name: string) => any;
  synth?: { pause(): void; resume(): void };
  keys?: {
    addEventListener(type: 'keydown', listener: (event: any) => void): void;
    removeEventListener(type: 'keydown', listener: (event: any) => void): void;
  };
  workletUrl?: string;
}

export interface MicOptions {
  send: (wav: ArrayBuffer) => Promise<string>;
  /** Asked at each start; null writes only at the end. */
  live?: () => Live | null;
  onState?: (update: MicUpdate) => void;
  env?: MicEnv;
}

export interface Mic {
  readonly state: MicState;
  start(): Promise<void>;
  /** Ends the recording and transcribes it. */
  stop(): Promise<void>;
  /** Drops the recording or the pending answer. Also call this on unmount. */
  cancel(): void;
  toggle(): Promise<void>;
  /** The text up to `heard` belongs to the person now: later text starts after it. */
  commit(heard: number): void;
}

interface Take {
  blocks: Float32Array[];
  length: number;
  rate: number;
  live: Live | null;
  /** Where the text still being written starts, in input samples. */
  base: number;
  /** Where the phrase being spoken starts. */
  from: number;
  /** The finished phrases since `base`. */
  settled: string[];
  /** Goes up at each commit, so an older answer is dropped. */
  version: number;
  sent: number;
  notice?: string;
  asking?: Promise<void>;
  next?: ReturnType<typeof setTimeout>;
  stream?: any;
  context?: any;
  node?: any;
  timer?: ReturnType<typeof setTimeout>;
}

/** Averages each stretch of input samples into one output sample. */
export function resample(input: Float32Array, from: number, to: number = RATE): Float32Array {
  if (from === to) return input;
  const ratio = from / to;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.max(start + 1, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j] ?? 0;
    out[i] = sum / (end - start);
  }
  return out;
}

const rms = (data: Float32Array) => Math.sqrt(data.reduce((sum, s) => sum + s * s, 0) / (data.length || 1));

/** Loudness of each short frame, and the level under which a frame counts as quiet for this voice. */
function frames(data: Float32Array, rate: number) {
  const size = Math.round(rate * FRAME_SECONDS);
  const levels = Array.from({ length: Math.floor(data.length / size) }, (_, i) =>
    rms(data.subarray(i * size, (i + 1) * size)),
  );
  return { size, levels, quiet: Math.max(QUIET, Math.max(0, ...levels) * 0.1) };
}

export function hasSpeech(data: Float32Array, rate: number): boolean {
  const { levels, quiet } = frames(data, rate);
  return levels.some((level) => level > quiet);
}

/**
 * Where the first phrase can be settled: the middle of the last pause that follows speech. A phrase
 * that runs very long is cut at its quietest moment instead. 0 when it should stay open.
 */
export function cutPoint(data: Float32Array, rate: number): number {
  const { size, levels, quiet } = frames(data, rate);
  const pause = Math.ceil(PAUSE_SECONDS / FRAME_SECONDS);
  let spoken = false;
  let run = 0;
  let cut = 0;
  levels.forEach((level, i) => {
    if (level > quiet) {
      spoken = true;
      run = 0;
    } else if (++run >= pause && spoken) cut = (i + 1 - Math.floor(run / 2)) * size;
  });
  const longest = Math.floor(LONGEST_PHRASE_SECONDS / FRAME_SECONDS);
  if (cut || levels.length < longest) return cut;
  let best = Math.floor(longest / 2);
  for (let i = best; i < longest; i++) if ((levels[i] ?? 0) < (levels[best] ?? 0)) best = i;
  return best * size;
}

function slice({ blocks }: { blocks: Float32Array[] }, from: number, to: number): Float32Array {
  const out = new Float32Array(Math.max(0, to - from));
  let at = 0;
  for (const block of blocks) {
    const start = Math.max(0, from - at);
    const end = Math.min(block.length, to - at);
    if (end > start) out.set(block.subarray(start, end), at + start - from);
    at += block.length;
  }
  return out;
}

export function encodeWav(data: Float32Array): ArrayBuffer {
  const view = new DataView(new ArrayBuffer(44 + data.length * 2));
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  const u32 = (at: number, value: number) => view.setUint32(at, value, true);
  const u16 = (at: number, value: number) => view.setUint16(at, value, true);
  text(0, 'RIFF');
  u32(4, 36 + data.length * 2);
  text(8, 'WAVEfmt ');
  u32(16, 16);
  u16(20, 1);
  u16(22, 1);
  u32(24, RATE);
  u32(28, RATE * 2);
  u16(32, 2);
  u16(34, 16);
  text(36, 'data');
  u32(40, data.length * 2);
  data.forEach((s, i) => view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, s)) * 32767), true));
  return view.buffer as ArrayBuffer;
}

/** The usual `send`: posts the recording and resolves with the text. `kind` marks live requests. */
export const postDictation =
  (token: string, request: (url: string, init: any) => Promise<any> = (url, init) => fetch(url, init)) =>
  async (wav: ArrayBuffer, kind?: LiveKind): Promise<string> => {
    const res = await request('/dictate', {
      method: 'POST',
      headers: { 'content-type': 'audio/wav', 'x-jarvis-token': token, ...(kind && { 'x-jarvis-live': kind }) },
      body: wav,
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok)
      throw Object.assign(new Error(body.error ?? `dictation failed (${res.status})`), { status: res.status });
    return body.text ?? '';
  };

function browser(): MicEnv {
  const g = globalThis as any;
  const media = g.navigator?.mediaDevices; // missing when the page is not a secure context
  return {
    getUserMedia: media?.getUserMedia?.bind(media),
    AudioContext: g.AudioContext,
    AudioWorkletNode: g.AudioWorkletNode,
    synth: g.speechSynthesis,
    keys: g.document,
  };
}

export function createMic({ send, live, onState = () => {}, env = browser() }: MicOptions): Mic {
  const { getUserMedia, AudioContext, AudioWorkletNode, synth, keys, workletUrl = '/mic-worklet.js' } = env;
  let state: MicState = 'idle';
  let take: Take | null = null; // the recording in progress; cleared to abandon it
  synth?.resume(); // a reload can leave the browser's speech paused

  const report = (next: MicState, extra: Omit<MicUpdate, 'state'> = {}) => {
    state = next;
    onState({ state: next, ...extra });
  };
  const onKey = (event: any) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      cancel();
    }
  };

  function release(mine: Take) {
    clearTimeout(mine.timer);
    clearTimeout(mine.next);
    if (mine.node) mine.node.port.onmessage = null;
    mine.stream?.getTracks().forEach((t: any) => t.stop());
    mine.context?.close();
    mine.stream = mine.context = undefined;
    synth?.resume();
  }

  function finish() {
    keys?.removeEventListener('keydown', onKey);
    take = null;
  }

  function cancel() {
    if (!take) return;
    release(take);
    finish();
    report('idle');
  }

  const wav = (mine: Take, data: Float32Array) => encodeWav(resample(data, mine.rate));
  const joined = (parts: string[]) => parts.filter(Boolean).join(' ');

  /** One live request at a time. A busy server (429) is skipped; any other failure ends live text. */
  async function ask(mine: Take, data: Float32Array, kind: LiveKind): Promise<string | null> {
    const live = mine.live;
    if (!live) return null;
    try {
      return (await live.send(wav(mine, data), kind)).trim();
    } catch (e: any) {
      if (e.status !== 429 && take === mine) {
        mine.live = null;
        mine.notice = LIVE_LOST;
        if (state === 'recording') report('recording', { level: 0, notice: mine.notice });
      }
      return null;
    }
  }

  async function update(mine: Take) {
    const { version, from } = mine;
    const heard = mine.length;
    const data = slice(mine, from, heard);
    const cut = cutPoint(data, mine.rate);
    const phrase = cut ? data.subarray(0, cut) : data;
    const speech = hasSpeech(phrase, mine.rate);
    if (!cut && (!speech || heard === mine.sent)) return;
    const text = speech ? await ask(mine, phrase, cut ? 'phrase' : 'draft') : '';
    if (text === null || take !== mine || version !== mine.version) return;
    mine.sent = heard;
    if (cut) {
      mine.from = from + cut;
      mine.settled.push(text);
      if (speech) mine.live?.onText(joined(mine.settled), mine.from);
    } else mine.live?.onText(joined([...mine.settled, text]), heard);
  }

  function schedule(mine: Take, wait: number) {
    mine.next = setTimeout(() => {
      if (take !== mine || state !== 'recording' || !mine.live) return;
      const began = Date.now();
      mine.asking = update(mine).then(() => {
        if (take === mine && state === 'recording') schedule(mine, Math.max(0, EVERY_MS - (Date.now() - began)));
      });
    }, wait);
  }

  /** The words since `base`: the settled phrases plus the last one, or the whole stretch if live text failed. */
  async function write(mine: Take): Promise<string> {
    await mine.asking;
    const end = Math.min(mine.length, MAX_SECONDS * mine.rate);
    if (take !== mine) return '';
    if (mine.live) {
      const tail = slice(mine, mine.from, end);
      const last = hasSpeech(tail, mine.rate) ? await ask(mine, tail, 'phrase') : '';
      if (last !== null) return joined([...mine.settled, last]);
    }
    if (take !== mine) return '';
    return send(wav(mine, slice(mine, mine.base, end)));
  }

  async function start() {
    if (take) return;
    if (!getUserMedia || !AudioContext || !AudioWorkletNode) return report('error', { reason: micProblem() });
    const mine: Take = (take = {
      blocks: [],
      length: 0,
      rate: RATE,
      live: live?.() ?? null,
      base: 0,
      from: 0,
      settled: [],
      version: 0,
      sent: 0,
    });
    keys?.addEventListener('keydown', onKey);
    synth?.pause(); // so Jarvis's own voice is not recorded
    report('starting');
    try {
      const context = (mine.context = new AudioContext()); // created inside the click, or Safari keeps it suspended
      mine.stream = await getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      if (take !== mine) return release(mine); // cancelled while the browser was asking (cancel already closed the context)
      await context.resume?.();
      await context.audioWorklet.addModule(workletUrl);
      if (take !== mine) return; // cancel already closed it
      mine.rate = context.sampleRate;
      mine.node = new AudioWorkletNode(context, 'jarvis-capture');
      mine.node.port.onmessage = ({ data }: { data: Float32Array }) => {
        mine.blocks.push(data);
        mine.length += data.length;
        report('recording', { level: Math.min(1, rms(data) * 4), ...(mine.notice && { notice: mine.notice }) });
        if (mine.length >= MAX_SECONDS * mine.rate) void stop();
      };
      context.createMediaStreamSource(mine.stream).connect(mine.node);
      mine.node.connect(context.destination); // the worklet writes no output, so this stays silent
      mine.timer = setTimeout(() => void stop(), MAX_SECONDS * 1000);
      report('recording', { level: 0 });
      if (mine.live) {
        // A moment of silence loads the model now, so the first words are not kept waiting.
        mine.asking = ask(mine, new Float32Array(mine.rate / 10), 'draft').then(() => schedule(mine, EVERY_MS));
      }
    } catch (e: any) {
      release(mine);
      if (take !== mine) return;
      finish();
      report('error', { reason: micProblem(e) });
    }
  }

  async function stop() {
    const mine = take;
    if (!mine || state === 'transcribing') return;
    if (state !== 'recording') return cancel();
    release(mine);
    report('transcribing');
    try {
      const text = await write(mine);
      if (take !== mine) return;
      finish();
      if (text.trim()) report('idle', { text });
      else report('error', { reason: 'No speech was heard' });
    } catch (e: any) {
      if (take !== mine) return;
      finish();
      report('error', { reason: e.message });
    }
  }

  return {
    get state() {
      return state;
    },
    start,
    stop,
    cancel,
    toggle: () => (take ? stop() : start()),
    commit(heard) {
      if (!take || heard <= take.base) return;
      take.base = take.from = heard;
      take.settled = [];
      take.version++;
    },
  };
}
