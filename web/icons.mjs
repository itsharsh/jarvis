// The browser's icons, drawn from the one mark in src/logo.svg while building, so they cannot drift from it.
import fs from 'node:fs/promises';
import zlib from 'node:zlib';

const LOGO = new URL('./src/logo.svg', import.meta.url);
const TYPES = { svg: 'image/svg+xml', ico: 'image/x-icon', png: 'image/png' };
const INK = '#0b1426'; // the mark's own ground, for the one icon that may not be see-through
const FINE = 4; // samples across a pixel, for smooth edges

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** The circles of the mark, bottom first. Any other shape is refused, as it would be missing from the icons. */
function circles(svg) {
  const found = [];
  for (const [, tag, rest] of svg.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<([a-z]+)([^>]*)>/g)) {
    if (tag === 'svg' || tag === 'g') continue;
    if (tag !== 'circle') throw new Error(`The icons can only draw circles, not <${tag}>`);
    const at = Object.fromEntries([...rest.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value]));
    const [x, y, r, width] = [at.cx, at.cy, at.r, at['stroke-width'] ?? 0].map(Number);
    if (at.fill !== 'none') found.push({ x, y, from: 0, to: r, colour: rgb(at.fill) });
    if (at.stroke) found.push({ x, y, from: r - width / 2, to: r + width / 2, colour: rgb(at.stroke) });
  }
  return found;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length);
  body.copy(out, 4);
  out.writeUInt32BE(zlib.crc32(body), body.length + 4);
  return out;
}

/** The mark as a square PNG, on `back` or see-through. */
export function pngOf(svg, size, { back } = {}) {
  const shapes = circles(svg);
  const unit = Number(svg.match(/viewBox="0 0 (\d+) /)[1]) / size;
  const ground = back && rgb(back);
  const row = size * 4 + 1; // each row starts with its filter: none
  const raw = Buffer.alloc(row * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const sum = [0, 0, 0];
      let hits = 0;
      for (let i = 0; i < FINE * FINE; i++) {
        const px = (x + ((i % FINE) + 0.5) / FINE) * unit;
        const py = (y + (Math.floor(i / FINE) + 0.5) / FINE) * unit;
        const top = shapes.findLast((s) => {
          const d = Math.hypot(px - s.x, py - s.y);
          return d >= s.from && d <= s.to;
        });
        const colour = top?.colour ?? ground;
        if (!colour) continue;
        hits++;
        colour.forEach((c, k) => (sum[k] += c));
      }
      if (hits)
        raw.set([...sum.map((c) => Math.round(c / hits)), Math.round((hits / FINE ** 2) * 255)], y * row + 1 + x * 4);
    }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 6], 8); // 8 bits a channel, RGBA
  return Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    chunk('IHDR', head),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** PNGs in one .ico file. */
export function icoOf(pngs) {
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pngs.length, 4);
  let at = head.length;
  pngs.forEach((png, i) => {
    const entry = 6 + 16 * i;
    const size = png.readUInt32BE(16);
    head.set([size, size], entry);
    head.writeUInt16LE(1, entry + 4);
    head.writeUInt16LE(32, entry + 6);
    head.writeUInt32LE(png.length, entry + 8);
    head.writeUInt32LE(at, entry + 12);
    at += png.length;
  });
  return Buffer.concat([head, ...pngs]);
}

export const icons = (svg) => ({
  'icon.svg': svg,
  'favicon.ico': icoOf([16, 32].map((size) => pngOf(svg, size))),
  'apple-touch-icon.png': pngOf(svg, 180, { back: INK }),
});

const LINKS = [
  { rel: 'icon', href: '/favicon.ico', sizes: '16x16 32x32' },
  { rel: 'icon', href: '/icon.svg', type: TYPES.svg, sizes: 'any' },
  { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
];

/** Vite plugin: puts the icons in the build and links them from the page. Development serves them the same way. */
export function iconsPlugin() {
  const draw = async () => icons(await fs.readFile(LOGO, 'utf8'));
  return {
    name: 'jarvis-icons',
    transformIndexHtml: () => LINKS.map((attrs) => ({ tag: 'link', attrs, injectTo: 'head' })),
    async generateBundle() {
      for (const [fileName, source] of Object.entries(await draw())) this.emitFile({ type: 'asset', fileName, source });
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = req.url.split('?')[0].slice(1);
        if (!LINKS.some(({ href }) => href === `/${name}`)) return next();
        draw().then((files) => {
          res.setHeader('content-type', TYPES[name.split('.').pop()]);
          res.end(files[name]);
        }, next);
      });
    },
  };
}
