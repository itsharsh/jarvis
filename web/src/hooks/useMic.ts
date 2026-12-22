import { useCallback, useEffect, useRef, useState } from 'react';
import { drafts } from '../panels/store';
import { createInsert } from '../voice/insert';
import { createMic, postDictation, type Mic, type MicUpdate } from '../voice/mic';

const LIVE_KEY = 'jarvis.dictate.live';

/** "Write as I speak", remembered in this browser and on unless turned off. */
function savedLive(): boolean {
  try {
    return localStorage.getItem(LIVE_KEY) !== 'off';
  } catch {
    return true;
  }
}

/** Dictation. The words go in at the cursor of the text box that was open when it started; nothing is sent. */
export function useMic(token: string) {
  const [update, setUpdate] = useState<MicUpdate>({ state: 'idle' });
  const [live, setLiveState] = useState(savedLive);
  const wantLive = useRef(live);
  const mic = useRef<Mic | null>(null);
  const insert = useRef<ReturnType<typeof createInsert> | null>(null);
  const target = useRef<string | null>(null);

  useEffect(() => {
    const post = postDictation(token);
    const current = createMic({
      send: post,
      live: () =>
        wantLive.current && target.current
          ? {
              send: post,
              onText: (text, heard) => {
                if (target.current) drafts.hold(target.current);
                insert.current?.write(text, heard);
              },
            }
          : null,
      onState: (next) => {
        setUpdate(next);
        if (next.text) insert.current?.write(next.text);
        // Back to idle without text means it was thrown away (Escape). An error keeps what is shown.
        else if (next.state === 'idle') insert.current?.discard();
        if (next.state === 'idle' || next.state === 'error') {
          insert.current = null;
          drafts.hold(null);
        }
      },
    });
    mic.current = current;
    const unsubscribe = drafts.subscribe(() => insert.current?.edited());
    return () => {
      current.cancel();
      unsubscribe();
    };
  }, [token]);

  const toggle = useCallback(() => {
    const { state } = mic.current ?? {};
    if (state === 'idle' || state === 'error') {
      const key = (target.current = drafts.activeKey());
      insert.current = key
        ? createInsert(
            {
              get: () => drafts.get(key),
              caret: () => drafts.caret(key),
              set: (value, caret) => drafts.write(key, value, caret),
            },
            (heard) => mic.current?.commit(heard),
          )
        : null;
    }
    void mic.current?.toggle();
  }, []);

  const setLive = useCallback((on: boolean) => {
    wantLive.current = on;
    setLiveState(on);
    try {
      localStorage.setItem(LIVE_KEY, on ? 'on' : 'off');
    } catch {
      // Storage blocked: the choice lasts until the page is closed.
    }
  }, []);

  return { ...update, toggle, live, setLive };
}
