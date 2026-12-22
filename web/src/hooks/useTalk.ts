import { useCallback, useEffect, useState } from 'react';
import type { InboxMessage, Sent, Snapshot } from '../../../shared/types';
import { createListener } from '../voice/listen';
import { postDictation } from '../voice/mic';
import { createTalk, type TalkUpdate } from '../voice/talk';
import { createVoice } from '../voice/voice.js';

interface Latest {
  token: string;
  send: (message: InboxMessage) => Promise<Sent>;
  about: Pick<InboxMessage, 'itemId' | 'ticketKey'>;
}

/** The spoken conversation behind a click on Jarvis. */
export function useTalk(token: string, snapshot: Snapshot | null, send: Latest['send'], about: Latest['about']) {
  const [update, setUpdate] = useState<TalkUpdate>({ state: 'off', words: '', reply: '', other: '', notice: '' });
  // The conversation outlives renders, so it reads these when it needs them.
  const [latest] = useState<Latest>(() => ({ token, send, about }));
  useEffect(() => {
    Object.assign(latest, { token, send, about });
  });
  const [talk] = useState(() =>
    createTalk({
      voice: (onState) => createVoice({ onState }),
      listener: (events) =>
        createListener({
          events,
          send: (wav, kind) => postDictation(latest.token)(wav, kind),
          detector: async () => (await import('../voice/detector')).loadDetector(), // only now, it is large
        }),
      send: (message) => latest.send(message),
      about: () => latest.about,
      onState: setUpdate,
    }),
  );

  useEffect(() => () => talk.stop(), [talk]);
  const replies = snapshot?.replies;
  useEffect(() => talk.replies(replies ?? []), [replies, talk]);

  const toggle = useCallback(() => talk.toggle(), [talk]);
  const stop = useCallback(() => talk.stop(), [talk]);
  return { ...update, toggle, stop };
}
