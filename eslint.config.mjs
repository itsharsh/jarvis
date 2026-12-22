import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['web/dist', 'web/dist-demo'] },
  js.configs.recommended,
  { files: ['**/*.mjs'], languageOptions: { globals: globals.node } },
  { files: ['**/*.{ts,tsx}'], extends: [tseslint.configs.strict, reactHooks.configs.flat.recommended] },
  {
    files: ['test/*.ts'],
    rules: { '@typescript-eslint/no-non-null-assertion': 'off', '@typescript-eslint/no-explicit-any': 'off' },
  },
  { files: ['web/public/mic-worklet.js'], languageOptions: { globals: globals.audioWorklet } },
  { files: ['web/src/voice/voice.js', 'web/src/demo/**/*.js'], languageOptions: { globals: globals.browser } },
  prettier,
);
