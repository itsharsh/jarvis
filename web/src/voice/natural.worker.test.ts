import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { env, model, fromModel, fromTokenizer } = vi.hoisted(() => {
  const model = vi.fn<(input: { style: { data: Float32Array } }) => Promise<{ waveform: { data: Float32Array } }>>(
    async () => ({
      waveform: { data: new Float32Array(7) },
    }),
  );
  return {
    // As the library has them until told otherwise: everything may come from elsewhere.
    env: {
      allowRemoteModels: true,
      allowLocalModels: false,
      localModelPath: '/models/',
      useBrowserCache: true,
      backends: { onnx: { wasm: { wasmPaths: 'https://cdn.example/', numThreads: 0 } } },
    },
    model,
    fromModel: vi.fn(async () => model),
    fromTokenizer: vi.fn(async () => 'tokenizer'),
  };
});
vi.mock('@huggingface/transformers', () => ({
  env,
  AutoTokenizer: { from_pretrained: fromTokenizer },
  StyleTextToSpeech2Model: { from_pretrained: fromModel },
  Tensor: class {
    constructor(
      readonly type: string,
      readonly data: Float32Array,
      readonly dims: number[],
    ) {}
  },
}));
vi.mock('kokoro-js', () => ({
  KokoroTTS: class {
    constructor(readonly model: unknown) {}
    generate(text: string) {
      return (this as unknown as { generate_from_ids: (ids: unknown) => unknown }).generate_from_ids({
        dims: [1, text.length + 2],
      });
    }
  },
}));

const post = vi.fn();
const settle = () => new Promise((r) => setTimeout(r));
/** Styles for texts of 0 to 509 tokens, each filled with its own number. */
const styles = Float32Array.from({ length: 510 * 256 }, (_, i) => Math.floor(i / 256));

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('postMessage', post.mockReset());
});
afterEach(() => {
  vi.unstubAllGlobals();
  self.onmessage = null;
});

it('takes the model, the voice and the runtime from this server only', async () => {
  const fetched = vi.fn<(url: string) => Promise<Response>>(async () => new Response(styles.buffer));
  vi.stubGlobal('fetch', fetched);
  await import('./natural.worker');
  await settle();
  expect(env).toMatchObject({
    allowRemoteModels: false,
    allowLocalModels: true,
    localModelPath: '/voice/',
    useBrowserCache: false,
  });
  const { wasmPaths, numThreads } = env.backends.onnx.wasm as unknown as {
    wasmPaths: { mjs: string; wasm: string };
    numThreads: number;
  };
  for (const path of [wasmPaths.mjs, wasmPaths.wasm]) expect(path).toMatch(/^\/(?!\/)/);
  expect(numThreads).toBe(1); // the page is not isolated here
  expect(fetched.mock.calls).toEqual([['/voice/kokoro/voices/bf_emma.bin']]);
  expect(fromModel).toHaveBeenCalledWith('kokoro', { dtype: 'q8', device: 'wasm' });
  expect(fromTokenizer).toHaveBeenCalledWith('kokoro');
  expect(post.mock.calls.map(([m]) => m)).toEqual([{ ready: true }]);

  const say = async (text: string) => {
    self.onmessage?.({ data: { text } } as MessageEvent);
    await settle();
    return model.mock.lastCall?.[0].style.data;
  };
  expect(await say('Hello')).toEqual(new Float32Array(256).fill(5)); // the style for its length
  expect(post).toHaveBeenLastCalledWith({ sound: new Float32Array(7) }, { transfer: [expect.any(ArrayBuffer)] });
  expect(await say('x'.repeat(600))).toEqual(new Float32Array(256).fill(509));
});

it('says so when the voice is not there or a sentence cannot be made', async () => {
  vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
  await import('./natural.worker');
  await settle();
  expect(post.mock.calls.map(([m]) => m)).toEqual([{ failed: 'voice not found (404)' }]);

  vi.resetModules();
  vi.stubGlobal('fetch', async () => new Response(styles.buffer));
  await import('./natural.worker');
  await settle();
  model.mockRejectedValueOnce(new Error('out of memory'));
  self.onmessage?.({ data: { text: 'Hello' } } as MessageEvent);
  await settle();
  expect(post).toHaveBeenLastCalledWith({ failed: 'out of memory' }, { transfer: [] });
});
