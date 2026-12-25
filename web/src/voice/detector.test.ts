import { afterEach, expect, it, vi } from 'vitest';
import { loadDetector } from './detector';

const { ort, silero, load } = vi.hoisted(() => {
  const silero = {
    process: vi.fn<(frame: Float32Array) => Promise<{ isSpeech: number; notSpeech: number }>>(async () => ({
      isSpeech: 0.7,
      notSpeech: 0.3,
    })),
    reset_state: vi.fn(),
    release: vi.fn(async () => {}),
  };
  return {
    ort: { env: { wasm: {} as { wasmPaths?: { wasm: string }; numThreads?: number } } },
    silero,
    load: vi.fn(async (_ort: unknown, fetchModel: () => Promise<ArrayBuffer>) => (await fetchModel(), silero)),
  };
});
vi.mock('onnxruntime-web/wasm', () => ort);
vi.mock('@ricky0123/vad-web/dist/models', () => ({ Silero: { new: load } }));

afterEach(() => vi.unstubAllGlobals());

it('loads from this server only, on one thread, and passes on what the model says', async () => {
  const fetched = vi.fn<(url: string) => Promise<Response>>(async () => new Response('model'));
  vi.stubGlobal('fetch', fetched);
  const detector = await loadDetector();
  expect(ort.env.wasm.numThreads).toBe(1);
  for (const url of [ort.env.wasm.wasmPaths?.wasm, fetched.mock.calls[0]?.[0]]) expect(url).toMatch(/^\/(?!\/)/);
  expect(fetched).toHaveBeenCalledTimes(1);

  const frame = new Float32Array(512);
  await expect(detector.speech(frame)).resolves.toBe(0.7);
  expect(silero.process).toHaveBeenCalledWith(frame);
  detector.reset();
  expect(silero.reset_state).toHaveBeenCalledTimes(1);
  silero.release.mockRejectedValueOnce(new Error('already gone'));
  detector.release();
  expect(silero.release).toHaveBeenCalledTimes(1);
});

it('fails when the model is not there, so that loudness decides', async () => {
  vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
  await expect(loadDetector()).rejects.toThrow('voice detector not found (404)');
});
