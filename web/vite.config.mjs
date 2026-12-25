import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { iconsPlugin } from './icons.mjs';

// Imported by the server too, so development and build share one setup.
export default {
  root: fileURLToPath(new URL('.', import.meta.url)),
  configFile: false,
  plugins: [react(), iconsPlugin()],
  build: { outDir: 'dist', emptyOutDir: true, assetsInlineLimit: 0 }, // no data: urls, the policy forbids them
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    restoreMocks: true,
    setupFiles: ['./src/test-setup.ts'],
    // A busy machine can stretch half a second of work past the default 5 s. Fewer workers leave each test more of it.
    maxWorkers: '50%',
    testTimeout: 20_000,
  },
};
