/**
 * Motion tokens for code that uses motion/react. CSS uses the matching
 * --duration-* and --ease-* tokens. The app's MotionConfig (web/src/motion.ts)
 * gives the default spring and reduced motion; use these only to differ.
 */
export const durations = { fast: 0.15, base: 0.22, slow: 0.3 } as const; // seconds

export const easings = {
  out: [0.22, 1, 0.36, 1],
  inOut: [0.65, 0, 0.35, 1],
} as const;

export const springs = {
  /** Panels and nodes moving to a new place: settles without overshoot. */
  settle: { type: 'spring', visualDuration: 0.3, bounce: 0 },
  /** Something appearing or being picked: a small overshoot. */
  pop: { type: 'spring', visualDuration: 0.22, bounce: 0.2 },
} as const;
