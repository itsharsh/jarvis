// Dictation is done by the computer Jarvis runs on, so the static demo never opens the microphone.
import { useState } from 'react';
import type { MicState } from '../voice/mic';

const WHY = 'Voice works when Jarvis runs on your computer. Type here instead.';

export function useMic() {
  const [state, setState] = useState<MicState>('idle');
  const [live, setLive] = useState(true);
  return { state, reason: WHY, toggle: () => setState('error'), live, setLive, level: 0, notice: '' };
}
