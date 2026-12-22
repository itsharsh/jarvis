// The three things the shared code asks of node:path, for the browser.
export default {
  sep: '/',
  basename: (p) => p.split('/').filter(Boolean).at(-1) ?? '',
  relative: (from, to) => to.slice(from.length).replace(/^\//, ''),
};
