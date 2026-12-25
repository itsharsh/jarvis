import { useCallback, useEffect, useState } from 'react';

const VOICE_KEY = 'jarvis.voice.natural';

/** The natural voice is remembered in this browser, and on unless turned off. */
function savedOn(): boolean {
  try {
    return localStorage.getItem(VOICE_KEY) !== 'off';
  } catch {
    return true;
  }
}

export interface NaturalVoice {
  on: boolean;
  set(on: boolean): void;
}

/** Undefined until its files are known to be on this computer. */
export function useNaturalVoice(): NaturalVoice | undefined {
  const [there, setThere] = useState(false);
  const [on, setOn] = useState(savedOn);
  useEffect(() => {
    let gone = false;
    fetch('/voice')
      .then((res) => (res.ok ? res.json() : null))
      .then((answer: { natural?: boolean } | null) => !gone && setThere(answer?.natural === true))
      .catch(() => {}); // the system voice is used
    return () => {
      gone = true;
    };
  }, []);
  const set = useCallback((next: boolean) => {
    setOn(next);
    try {
      localStorage.setItem(VOICE_KEY, next ? 'on' : 'off');
    } catch {
      // Not remembered, but it works until the page is closed.
    }
  }, []);
  return there ? { on, set } : undefined;
}
