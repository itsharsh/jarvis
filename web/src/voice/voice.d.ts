// Types for voice.js.
export type VoiceState = 'off' | 'idle' | 'speaking' | 'unavailable';

export interface VoiceUpdate {
  state: VoiceState;
  /** Name of the on-device voice in use. */
  voice?: string;
  /** Why, together with 'unavailable'. */
  reason?: string;
}

export interface Voice {
  readonly on: boolean;
  /** Call from a click. Speaks the brief, then whatever `say` is given. */
  start(brief?: string): void;
  stop(): void;
  /** Ignored while off. */
  say(text: string): void;
}

export interface VoiceOptions {
  synth?: unknown;
  Utterance?: unknown;
  onState?: (update: VoiceUpdate) => void;
}

export function createVoice(options?: VoiceOptions): Voice;
export function speakable(text: string, maxWords?: number): string;
export function chunks(text: string, max?: number): string[];
export function pickVoice<V extends { lang: string; localService: boolean }>(voices: V[]): V | null;
