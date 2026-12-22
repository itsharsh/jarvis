// Speaking is transcribed by the computer Jarvis runs on, so the static demo only says so.
import { useState } from 'react';
import type { TalkUpdate } from '../voice/talk';

const WHY = 'Voice works when Jarvis runs on your computer. Open Conversation to type instead.';

export function useTalk() {
  const [notice, setNotice] = useState('');
  const update: TalkUpdate = { state: 'off', words: '', reply: '', other: '', notice };
  return { ...update, toggle: () => setNotice((said) => (said ? '' : WHY)), stop: () => setNotice('') };
}
