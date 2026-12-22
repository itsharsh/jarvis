// Reads Jarvis's replies aloud in the page, using only voices that run on this computer.
const MAX_WORDS = 60;
const MAX_CHUNK = 200; // Chrome cuts off long utterances
const WITHHELD = 'Part of this reply looks sensitive, so please read it on screen.';
const REST = 'The rest is on screen.';

// ---- text ----

const SECRET = [
  /[\w.+-]+@[\w-]+(\.[\w-]+)+/, // email
  /-----BEGIN [A-Z ]*KEY-----/,
  /\b(sk|rk|pk)[-_][A-Za-z0-9_-]{12,}/,
  /\bgh[pousr]_[A-Za-z0-9]{16,}/,
  /\bgithub_pat_\w{20,}/,
  /\bglpat-[\w-]{16,}/,
  /\b(AKIA|ASIA)[0-9A-Z]{16}\b/,
  /\bxox[abprs]-[\w-]{10,}/,
  /\bAIza[\w-]{30,}/,
  /\beyJ[\w-]{8,}\.[\w-]{8,}/,
  /\bbearer\s+[\w.~+/-]{12,}/i,
  /(password|passwd|passcode|pwd|secret|token|api[ _-]?key|otp)["'`*]*\s*(is|=|:)\s*["'`*]*(?=\S*\d)\S{4,}/i,
  /[a-z]+:\/\/[^\s/:@]+:[^\s/@]+@/i, // credentials inside a URL
  /\b(?:\d[ -]?){13,19}\b/, // card number
];
// Checked after URLs, paths and hashes are gone: any other long mix of letters and digits.
const OPAQUE = /(?<![\w+/=-])(?=[\w+/=-]*\d)(?=[\w+/=-]*[A-Za-z])[\w+/=-]{24,}/;

const HASH = /\b(?=[a-f]*\d)[0-9a-f]{7,64}\b|\b[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi;
const URLS = /\b[a-z][a-z0-9+.-]*:\/\/\S+|\bwww\.\S+/gi;
// Starts like a path, has two or more slashes, or ends in a file name. "CI/CD" and "and/or" stay.
const PATHS =
  /(?<![\w/])(?:~|\.{1,2})?\/[\w.@-][^\s,;)]*|[\w.@~-]*(?:\/[\w.@-]+){2,}\/?|[\w.@-]+\/[\w@-]+\.[A-Za-z]\w{0,5}(?::\d+)?/g;

function dropBlocks(text) {
  const out = [];
  let fence = null;
  let table = false;
  let blank = true;
  let code = false;
  const lines = text.split(/\r?\n/);
  const separator = (s = '') => s.includes('|') && s.includes('-') && /^[\s|:-]+$/.test(s);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const mark = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
    if (fence) {
      if (mark?.startsWith(fence) && line.trim() === mark) fence = null;
      continue;
    }
    if (mark) {
      fence = mark;
      continue;
    }
    if (/^\s*\|/.test(line) || separator(line) || (line.includes('|') && (table || separator(lines[i + 1])))) {
      table = true;
      continue;
    }
    table = false;
    code = /^( {4}|\t)/.test(line) && (code || blank) && !/^\s*([-*+]|\d+\.)\s/.test(line);
    blank = !line.trim();
    if (!code) out.push(line);
  }
  return out;
}

const plain = (line) =>
  line
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\((?:[^()]|\([^)]*\))*\)/g, '$1') // keep the link label
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
    .replace(/^\s*\[[^\]]+\]:\s.*$/, '')
    .replace(/`([^`]*)`/g, (_, code) => (/[/\\]/.test(code) ? '' : code))
    .replace(URLS, '')
    .replace(PATHS, '')
    .replace(HASH, '')
    .replace(/<\/?[A-Za-z][^>]*>/g, '')
    .replace(/^\s*(?:>\s*)*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+)?(?:\[[ x~!]\]\s*)?/i, '')
    .replace(/^\s*([-*_])(\s*\1){2,}\s*$/, '')
    .replace(/\*+|~~|`|(?<!\w)_+|_+(?!\w)/g, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+/g, ' ')
    .replace(/ ([.,;:!?])/g, '$1')
    .trim();

/** Turns a reply into what should be read out: '' when there is nothing worth saying. */
export function speakable(text, maxWords = MAX_WORDS) {
  const lines = dropBlocks(String(text ?? ''));
  if (SECRET.some((r) => r.test(lines.join('\n')))) return WITHHELD;
  const clean = lines
    .map(plain)
    .filter((l) => /[\p{L}\p{N}]/u.test(l))
    .map((l) => (/[.!?:;,]$/.test(l) ? l : `${l}.`));
  if (clean.some((l) => OPAQUE.test(l))) return WITHHELD;

  const picked = [];
  let count = 0;
  const all = clean.flatMap((l) => l.split(/(?<=[.!?])\s+/));
  for (const sentence of all) {
    const words = sentence.split(' ').length;
    if (count + words > maxWords) break;
    picked.push(sentence);
    count += words;
  }
  if (picked.length === all.length) return picked.join(' ');
  if (!picked.length) picked.push(`${all[0].split(' ').slice(0, maxWords).join(' ')}.`);
  return `${picked.join(' ')} ${REST}`;
}

/** Splits speakable text into utterances short enough to be read to the end. */
export function chunks(text, max = MAX_CHUNK) {
  return text.split(/(?<=[.!?])\s+/).flatMap((sentence) => {
    const parts = [];
    let part = '';
    for (const word of sentence.split(' ')) {
      if (part && part.length + word.length + 1 > max) {
        parts.push(part);
        part = word;
      } else part = part ? `${part} ${word}` : word;
    }
    return part ? [...parts, part] : parts;
  });
}

// ---- voice ----

/** Only on-device voices: en-IN, then en-GB, then any English. A remote voice would send the text away. */
export function pickVoice(voices) {
  const local = voices.filter((v) => v.localService === true && /^en([-_]|$)/i.test(v.lang));
  const lang = (v) => v.lang.replace('_', '-').toLowerCase();
  return local.find((v) => lang(v) === 'en-in') ?? local.find((v) => lang(v) === 'en-gb') ?? local[0] ?? null;
}

export function createVoice({
  synth = globalThis.speechSynthesis,
  Utterance = globalThis.SpeechSynthesisUtterance,
  onState = () => {},
} = {}) {
  let on = false;
  let voice = null;
  let queue = [];
  let current = null; // also keeps Chrome from discarding the utterance before it ends
  let last = '';

  function report() {
    const state = !on ? 'off' : !voice ? 'unavailable' : current ? 'speaking' : 'idle';
    const info = { state };
    if (state === 'unavailable')
      info.reason = synth && Utterance ? 'No on-device English voice' : 'This browser cannot speak';
    else if (voice && on) info.voice = voice.name;
    const key = JSON.stringify(info);
    if (key !== last) {
      last = key;
      onState(info);
    }
  }

  function next() {
    if (!on || !voice || current || !queue.length) return report();
    const utterance = (current = new Utterance(queue.shift()));
    utterance.voice = voice;
    utterance.lang = voice.lang;
    const done = () => {
      if (current === utterance) {
        current = null;
        next();
      }
    };
    utterance.onend = done;
    utterance.onerror = done;
    synth.speak(utterance);
    report();
  }

  // Browsers load their voice list late, so it is looked up again when it changes.
  function voicesChanged() {
    voice = pickVoice(synth.getVoices());
    next();
  }

  function say(text) {
    if (!on) return;
    const clean = speakable(text);
    if (clean) queue.push(...chunks(clean));
    next();
  }

  return {
    get on() {
      return on;
    },
    start(brief) {
      if (on) return;
      on = true;
      if (!synth || !Utterance) return report();
      synth.addEventListener?.('voiceschanged', voicesChanged);
      synth.cancel(); // anything left over from before a reload
      voice = pickVoice(synth.getVoices());
      say(brief);
    },
    stop() {
      if (!on) return;
      on = false;
      queue = [];
      current = null;
      synth?.removeEventListener?.('voiceschanged', voicesChanged);
      synth?.cancel();
      report();
    },
    say,
  };
}
