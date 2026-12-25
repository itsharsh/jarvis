// What the voice detector's numbers mean. One number per 32 ms of sound: how likely it is speech, 0 to 1.
export const FRAME_SECONDS = 0.032;
const START = 0.5;
const STAY = 0.35; // lower once speaking, so a soft word end is not taken for a pause
const SURE = 0.8;
const WINDOW = 15; // 0.48 s
const NEEDED = 8; // 0.26 s of it: a quick "Stop" is long enough, a click or a knock is not

export const isSpeech = (chance: number, speaking: boolean): boolean => chance >= (speaking ? STAY : START);

/** True when the person is talking over Jarvis. Stricter than hearing them in silence: a false stop loses the reply. */
export const interrupts = (chances: readonly number[]): boolean =>
  chances.slice(-WINDOW).filter((chance) => chance >= SURE).length >= NEEDED;
