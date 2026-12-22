import { useCallback, useEffect, useState } from 'react';
import type { InboxMessage, Sent, Snapshot } from '../../../shared/types';
import { createListener } from '../voice/listen';
import { postDictation } from '../voice/mic';
import { createNatural } from '../voice/natural';
import { createTalk, type TalkUpdate } from '../voice/talk';
import { createVoice } from '../voice/voice.js';
import { useNaturalVoice } from './useNaturalVoice';

interface Latest {
  token: string;
  send: (message: InboxMessage) => Promise<Sent>;
  about: Pick<InboxMessage, 'itemId' | 'ticketKey'>;
  /** The natural voice is installed and wanted. */
  natural: boolean;
}

/** The spoken conversation behind a click on Jarvis. */
export function useTalk(token: string, snapshot: Snapshot | null, send: Latest['send'], about: Latest['about']) {
  const [update, setUpdate] = useState<TalkUpdate>({ state: 'off', words: '', reply: '', other: '', notice: '' });
  const voice = useNaturalVoice();
  const natural = voice?.on === true;
  // The conversation outlives renders, so it reads these when it needs them.
  const [latest] = useState<Latest>(() => ({ token, send, about, natural }));
  useEffect(() => {
    Object.assign(latest, { token, send, about, natural });
  });
  const [talk] = useState(() =>
    createTalk({
      voice: (onState) => createVoice({ onState, natural: createNatural, wantsNatural: () => latest.natural }),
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
  useEffect(() => talk.chooseVoice(), [natural, talk]);
  const replies = snapshot?.replies;
  useEffect(() => talk.replies(replies ?? []), [replies, talk]);

  const toggle = useCallback(() => talk.toggle(), [talk]);
  const stop = useCallback(() => talk.stop(), [talk]);
  return { ...update, natural: voice, toggle, stop };
}
