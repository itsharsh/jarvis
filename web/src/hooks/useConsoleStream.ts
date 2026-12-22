import { useCallback, useEffect, useRef, useState } from 'react';
import type { InboxMessage, Sent, Snapshot } from '../../../shared/types';

export interface ConsoleStream {
  /** null until the first one arrives; the last one stays while disconnected. */
  snapshot: Snapshot | null;
  connected: boolean;
  /** Needed by every POST. Changes when the server restarts. */
  token: string;
  send(message: InboxMessage): Promise<Sent>;
  /** Asks the server to check the board now. Says so when it has to wait. */
  refresh(): Promise<'running' | 'fresh' | 'wait'>;
}

/** The live data from the server, and the way to send words back. */
export function useConsoleStream(): ConsoleStream {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [token, setToken] = useState('');
  const latestToken = useRef('');

  useEffect(() => {
    const source = new EventSource('/events');
    source.addEventListener('token', (event: MessageEvent<string>) => {
      latestToken.current = event.data;
      setToken(event.data);
      setConnected(true);
    });
    source.onmessage = (event: MessageEvent<string>) => setSnapshot(JSON.parse(event.data) as Snapshot);
    source.onerror = () => setConnected(false); // the browser reconnects by itself
    return () => source.close();
  }, []);

  const send = useCallback(async (message: InboxMessage): Promise<Sent> => {
    const response = await fetch('/inbox', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-jarvis-token': latestToken.current },
      body: JSON.stringify(message),
    }).catch(() => {
      throw new Error('The console server is not running. Your text is kept.');
    });
    const body = (await response.json().catch(() => ({}))) as { record?: Sent; error?: string };
    if (!response.ok || !body.record)
      throw new Error(body.error ?? `Not sent (${response.status}). Your text is kept.`);
    return body.record;
  }, []);

  const refresh = useCallback(async () => {
    const response = await fetch('/refresh', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-jarvis-token': latestToken.current },
      body: '{}',
    });
    if (!response.ok) throw new Error(`Not checked (${response.status})`);
    return ((await response.json()) as { state: 'running' | 'fresh' | 'wait' }).state;
  }, []);

  return { snapshot, connected, token, send, refresh };
}
