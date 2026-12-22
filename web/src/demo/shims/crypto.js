// snapshot.mjs only uses a hash to tell one draft from the next; the demo needs no cryptography for that.
export function createHash() {
  let hash = 0x811c9dc5;
  const api = {
    update(text) {
      for (const c of text) hash = Math.imul(hash ^ c.codePointAt(0), 0x01000193) >>> 0;
      return api;
    },
    digest: () => hash.toString(16).padStart(16, '0'),
  };
  return api;
}
