// Who has the floor: what the microphone may take in around Jarvis's own voice, and when an interruption was
// not a person. Nothing here looks at words, because an echo can be transcribed as anything.
import type { VoiceUpdate } from './voice.js';

/**
 * What the microphone picks up is still thrown away for this long after Jarvis's sound has ended. The browser
 * reports the end when it hands over the last sample; that still has to pass the speakers (up to about 0.3 s
 * for wireless ones), fade in the room, and come back in through the microphone.
 */
export const TAIL_SECONDS = 0.7;
/**
 * After the tail, nobody may speak for this long before anything counts as said. Speech that began while Jarvis
 * could be heard is so dropped whole: "don't delete it" must not arrive as "delete it". A gap between two words
 * is mostly shorter.
 */
export const ONSET_SILENCE_SECONDS = 0.3;
/** After an interruption and the tail, how soon a person must start to say something that is sent. */
export const ANSWER_SECONDS = 4;
const MOST_FALSE_STOPS = 2; // in one conversation

/** Whether the microphone is closed, and whether someone talking over Jarvis may still stop it. */
export function microphone(voice: VoiceUpdate, trusted: boolean): [closed: boolean, interruptible: boolean] {
  const speaking = voice.state === 'speaking';
  const audible = voice.audible === true;
  // The system voice does not say when it sounds, so all of its turn counts.
  if (!trusted || (speaking && !voice.interruptible)) return [speaking || audible, false];
  return [audible, true];
}

/** The part of `block` that comes after the tail, of which `left` samples remain, and what then remains. */
export function afterTail(block: Float32Array, left: number): [kept: Float32Array, left: number] {
  const dropped = Math.min(left, block.length);
  return [block.subarray(dropped), left - dropped];
}

/**
 * What an interruption was. `sent`: something said since then was sent. `due`: its time is up. `active`: someone
 * is speaking, or what they said is being turned into text.
 */
export function verdict(stop: { sent: boolean; due: boolean; active: boolean }): 'person' | 'false stop' | 'open' {
  if (stop.sent) return 'person';
  return stop.due && !stop.active ? 'false stop' : 'open';
}

/** Twice stopped by nobody: it hears itself, so speaking no longer stops it. */
export const mayInterrupt = (falseStops: number): boolean => falseStops < MOST_FALSE_STOPS;
