// Takes the place of hooks/useConsoleStream in the static demo: nothing is asked of any server.
import { useCallback, useEffect, useState } from 'react';
import type { Snapshot } from '../../../shared/types';
import type { ConsoleStream } from '../hooks/useConsoleStream';
import { createDemoConsole } from './engine.js';

const TICK_MS = 500;

export function useConsoleStream(): ConsoleStream {
  const [demo] = useState(createDemoConsole);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);

  useEffect(() => {
    let last = '';
    const tick = async () => {
      const next = await demo.snapshot();
      const news = JSON.stringify({ ...next, at: undefined }); // the time alone is not news
      if (news === last) return;
      last = news;
      setSnapshot(next);
    };
    void tick();
    const timer = setInterval(() => void tick(), TICK_MS);
    return () => clearInterval(timer);
  }, [demo]);

  const send = useCallback(
    async (...[message]: Parameters<ConsoleStream['send']>) => {
      const record = await demo.send(message);
      setSnapshot(await demo.snapshot());
      return record;
    },
    [demo],
  );
  const refresh = useCallback<ConsoleStream['refresh']>(() => Promise.resolve('fresh'), []);

  return { snapshot, connected: true, token: '', send, refresh };
}
