// The browser's Back goes up a level of the map: one history entry for each level that is open.
import { useEffect, useRef } from 'react';

export function useBackButton(depth: number, up: () => void) {
  const pushed = useRef(0);
  const own = useRef(0);
  const latest = useRef(up);
  useEffect(() => {
    latest.current = up;
  });
  useEffect(() => {
    for (; pushed.current < depth; pushed.current += 1) window.history.pushState({ level: pushed.current + 1 }, '');
    if (pushed.current > depth) {
      // Gone up by other means: take our entries with us.
      own.current += 1;
      window.history.go(depth - pushed.current);
      pushed.current = depth;
    }
  }, [depth]);
  useEffect(() => {
    const popped = () => {
      if (own.current) own.current -= 1;
      else if (pushed.current) {
        pushed.current -= 1;
        latest.current();
      }
    };
    window.addEventListener('popstate', popped);
    return () => window.removeEventListener('popstate', popped);
  }, []);
}
