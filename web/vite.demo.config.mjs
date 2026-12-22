// `npm run build:demo`: the same page as a folder of plain files, with the made-up demo in place of the server.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import base from './vite.config.mjs';

const SITE = 'https://jarvis.itsharsh.com';
const TITLE = 'Jarvis: a live map of your Claude Code agents';
const ABOUT =
  'A demo of Jarvis with made-up projects: products, tickets and the agents working on them, on one live map.';

const here = (file) => fileURLToPath(new URL(file, import.meta.url));
const DEMO = here('./src/demo/');

/** What the demo swaps in: the modules that reach a server, and the Node ones the shared code imports. */
const SWAPS = [
  [/(^|\/)useConsoleStream$/, 'useConsoleStream.ts'],
  [/\/useMic$/, 'useMic.ts'],
  [/\/useTalk$/, 'useTalk.ts'],
  [/\/Credit$/, 'Credit.tsx'],
  [/^\.\/config\.mjs$/, 'shims/config.js'],
  [/^node:path$/, 'shims/path.js'],
  [/^node:crypto$/, 'shims/crypto.js'],
];

const meta = (attrs) => ({ tag: 'meta', attrs, injectTo: 'head' });

function demo() {
  return {
    name: 'jarvis-static-demo',
    enforce: 'pre',
    resolveId(source, importer) {
      if (!importer || importer.startsWith(DEMO)) return null; // the demo's own files get the real modules
      const swap = SWAPS.find(([asked]) => asked.test(source));
      return swap ? path.join(DEMO, swap[1]) : null;
    },
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => ({
        html: html.replace('<title>Jarvis</title>', `<title>${TITLE}</title>`),
        tags: [
          meta({ name: 'description', content: ABOUT }),
          { tag: 'link', attrs: { rel: 'canonical', href: `${SITE}/` }, injectTo: 'head' },
          meta({ property: 'og:type', content: 'website' }),
          meta({ property: 'og:url', content: `${SITE}/` }),
          meta({ property: 'og:title', content: TITLE }),
          meta({ property: 'og:description', content: ABOUT }),
          meta({ property: 'og:image', content: `${SITE}/og.png` }),
          meta({ property: 'og:image:width', content: '1200' }),
          meta({ property: 'og:image:height', content: '630' }),
          meta({ property: 'og:image:alt', content: 'A map of made-up products and the agents working on them' }),
          meta({ name: 'twitter:card', content: 'summary_large_image' }),
          meta({ name: 'theme-color', content: '#0b1426' }),
        ],
      }),
    },
  };
}

export default {
  ...base,
  plugins: [demo(), ...base.plugins],
  publicDir: here('./demo-public'),
  build: { ...base.build, outDir: 'dist-demo' },
};
