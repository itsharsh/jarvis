// The voice detector: Silero VAD, run by onnxruntime in the page. It looks at the sound listen.ts already
// has, so there is one microphone stream. Every file comes from this server.
// Import this only when a conversation starts: it brings a runtime of about 15 MB.
import { Silero } from '@ricky0123/vad-web/dist/models';
import model from '@ricky0123/vad-web/dist/silero_vad_v6.onnx?url';
import * as ort from 'onnxruntime-web/wasm';
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import type { Detector } from './listen';

async function fetchFile(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`voice detector not found (${res.status})`);
  return res.arrayBuffer();
}

export async function loadDetector(): Promise<Detector> {
  ort.env.wasm.wasmPaths = { wasm };
  ort.env.wasm.numThreads = 1; // more would need workers made from a blob:, which the policy forbids
  const silero = await Silero.new(ort, () => fetchFile(model));
  return {
    speech: async (frame) => (await silero.process(frame)).isSpeech,
    reset: () => silero.reset_state(),
    release: () => void silero.release().catch(() => {}),
  };
}
