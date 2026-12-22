// Types for voice.js.
export type VoiceState = 'off' | 'idle' | 'speaking' | 'unavailable';

export interface VoiceUpdate {
  state: VoiceState;
  /** Name of the on-device voice in use. */
  voice?: string;
  /** Why, together with 'unavailable'. */
  reason?: string;
  /** Speaking with a voice the browser can subtract from the microphone, so the person may talk over it. */
  interruptible?: boolean;
  /** The natural voice's sound is playing now. Also true for a moment after `hush`, until it has ended. */
  audible?: boolean;
  /** Something to tell the person, once. */
  notice?: string;
}

/** The natural voice: one sentence at a time. */
export interface VoiceEngine {
  /** `done` is called when it has been said to the end. */
  speak(text: string, done: () => void): void;
  /** Gets a sentence ready that comes later. Asking twice is the same as asking once. */
  prepare(text: string): void;
  /** Silent at once; `done` is not called. */
  hush(): void;
  close(): void;
}

export interface Voice {
  readonly on: boolean;
  /** Call from a click. Speaks the brief, then whatever `say` is given. */
  start(brief?: string): void;
  stop(): void;
  /** Stops what is being said and what was still to come, and stays on. */
  hush(): void;
  /** Looks again at which voice is wanted. */
  choose(): void;
  /** Ignored while off. */
  say(text: string): void;
}

export interface VoiceOptions {
  synth?: unknown;
  Utterance?: unknown;
  natural?: ((lost: () => void, audible: (on: boolean) => void) => VoiceEngine) | null;
  wantsNatural?: () => boolean;
  onState?: (update: VoiceUpdate) => void;
}

export const NO_NATURAL: string;
export function createVoice(options?: VoiceOptions): Voice;
export function speakable(text: string, maxWords?: number): string;
export function chunks(text: string, max?: number): string[];
export function pieces(text: string, max?: number): string[];
export function pickVoice<V extends { lang: string; localService: boolean }>(voices: V[]): V | null;
