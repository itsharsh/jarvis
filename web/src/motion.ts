import type { MotionConfigProps } from 'motion/react';

/** The one motion setting for the whole app. App wraps everything in <MotionConfig {...motionConfig}>. */
export const motionConfig = {
  reducedMotion: 'user',
  transition: { type: 'spring', duration: 0.35, bounce: 0 },
} satisfies MotionConfigProps;
