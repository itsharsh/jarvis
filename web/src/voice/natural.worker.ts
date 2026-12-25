// Turns sentences into speech with Kokoro, away from the page so the map and the microphone keep running.
// The model, its voice and the runtime all come from this server. transformers.js would otherwise ask
// Hugging Face and a CDN for them, and kokoro-js would ask Hugging Face for the voice.
import { AutoTokenizer, env, StyleTextToSpeech2Model, Tensor } from '@huggingface/transformers';
import { KokoroTTS } from 'kokoro-js';
// Its package does not export these two, and the bundler must not fold the first into this file: every thread
// starts from it.
import mjs from '../../../node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.mjs?url';
import wasm from '../../../node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.wasm?url';
import type { FromWorker, ToWorker } from './natural';

const VOICE = 'bf_emma'; // British: there is no Indian English one
const STYLE = 256; // numbers in one style; the file holds one for each length of text
const LONGEST = 509;

env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = '/voice/';
env.useBrowserCache = false;
Object.assign(env.backends.onnx.wasm ?? {}, {
  wasmPaths: { mjs, wasm },
  numThreads: self.crossOriginIsolated ? Math.min(4, Math.ceil(navigator.hardwareConcurrency / 2)) : 1,
});

const post = (message: FromWorker, move: Transferable[] = []) => self.postMessage(message, { transfer: move });

/** Kokoro with the voice from this server; the original downloads it. */
class Kokoro extends KokoroTTS {
  styles = new Float32Array();

  override async generate_from_ids(input_ids: Tensor, { speed = 1 } = {}) {
    const at = STYLE * Math.min(Math.max((input_ids.dims.at(-1) ?? 0) - 2, 0), LONGEST);
    const style = new Tensor('float32', this.styles.slice(at, at + STYLE), [1, STYLE]);
    const { waveform } = await this.model({ input_ids, style, speed: new Tensor('float32', [speed], [1]) });
    return { audio: waveform.data } as Awaited<ReturnType<KokoroTTS['generate_from_ids']>>;
  }
}

async function load(): Promise<Kokoro> {
  const [model, tokenizer, voice] = await Promise.all([
    StyleTextToSpeech2Model.from_pretrained('kokoro', { dtype: 'q8', device: 'wasm' }),
    AutoTokenizer.from_pretrained('kokoro'),
    fetch(`/voice/kokoro/voices/${VOICE}.bin`),
  ]);
  if (!voice.ok) throw new Error(`voice not found (${voice.status})`);
  const kokoro = new Kokoro(model as StyleTextToSpeech2Model, tokenizer);
  kokoro.styles = new Float32Array(await voice.arrayBuffer());
  return kokoro;
}

const kokoro = load();
kokoro.then(
  () => post({ ready: true }),
  (e: Error) => post({ failed: e.message }),
);

self.onmessage = async ({ data: { text } }: MessageEvent<ToWorker>) => {
  try {
    const { audio } = await (await kokoro).generate(text, { voice: VOICE });
    post({ sound: audio }, [audio.buffer]);
  } catch (e) {
    post({ failed: (e as Error).message });
  }
};
