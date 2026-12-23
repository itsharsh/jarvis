// Pure: what the page may send. Shared by the server and the demo that runs in the browser.
const TYPES = ['message', 'decision', 'approve', 'start', 'done', 'move', 'drop', 'review', 'close'];
const LINES = ['optionId', 'questionId', 'action']; // one line of plain text
const IDS = ['itemId', 'ticketKey', 'agentId', 'sessionId', 'draftId', ...LINES];
const FIELDS = ['type', ...IDS, 'optionIds', 'maybe', 'other', 'rev', 'target', 'place', 'text', 'anyway'];
export const ID = /^[\w.:-]{1,64}$/;
export const LINE = /^\P{Cc}{1,300}$/u; // an option or question written as plain text is its own id
export const MAX_TEXT = 4000; // the page says so too: web/src/panels/text.ts
export const MAX_OTHER = 500; // the deck says so too: web/src/deck/logic.ts
export const KINDS = ['choice', 'yesno', 'yesnomaybe', 'multi', 'docupdate'];
/** What a document update can be answered with. Only `publish` allows anything, and it is sent as an approval. */
export const DOC_ACTIONS = {
  publish: 'Publish this text',
  covered: 'Already covered',
  keep: 'Keep as is',
  skip: "Don't update", // final: only a new question asks again
};
const MAX_OPTIONS = 12; // of a multi question
const MAX_OPTION_ID = 80; // so that every one of them fits in one answer
const MAX_DETAIL = 600;
const MAX_TITLE = 200; // the title is part of the action, which is one line

export class InputError extends Error {}
export const need = (ok, message) => {
  if (!ok) throw new InputError(message);
};

const isLine = (v, max = 300) => typeof v === 'string' && LINE.test(v) && v.trim() !== '' && v.length <= max;
const short = (v, max) => v === undefined || (typeof v === 'string' && v.length <= max);

/**
 * An address a page can link to. Kept short and plain, so that a full approval fits in one request. No `@` in
 * front of the path: what comes before it is a password, or made to look like the host.
 */
const isWebUrl = (v) =>
  typeof v === 'string' &&
  /^(?=[\x21-\x7e]+$)https?:\/\/[^/?#\\@]+([/?#].*)?$/i.test(v) &&
  v.length <= 1000 &&
  URL.canParse(v);

/** The text proposed for a page elsewhere, and which answers it offers. */
function checkDocUpdate({ target, current, proposed, note, place, actions, options }) {
  need(isLine(target?.title, MAX_TITLE), `target.title is one line, up to ${MAX_TITLE} characters`);
  need(isWebUrl(target.url), 'target.url is an http or https address, up to 1000 plain characters');
  need(short(proposed, MAX_TEXT) && proposed?.trim(), `proposed is text, up to ${MAX_TEXT} characters`);
  need(short(current, MAX_TEXT), `current is text, up to ${MAX_TEXT} characters`);
  need(short(note, MAX_TEXT), `note is text, up to ${MAX_TEXT} characters`);
  need(place === undefined || isLine(place), 'place is one line, up to 300 characters');
  need(options === undefined, 'a docupdate question takes actions, not options');
  need(
    actions === undefined ||
      (Array.isArray(actions) &&
        actions.length > 0 &&
        new Set(actions).size === actions.length &&
        actions.every((a) => typeof a === 'string' && Object.hasOwn(DOC_ACTIONS, a))),
    `actions is a list of: ${Object.keys(DOC_ACTIONS).join(', ')}`,
  );
}

/** The options of a question with a kind. */
function checkOptions({ kind, options }) {
  const fixed = { yesno: ['yes', 'no'], yesnomaybe: ['yes', 'no', 'maybe'] }[kind];
  if (fixed && options === undefined) return;
  need(Array.isArray(options), `a ${kind} question needs a list of options`);
  if (!fixed) need(options.length >= 2 && options.length <= MAX_OPTIONS, `multi takes 2 to ${MAX_OPTIONS} options`);
  const ids = options.map((o) => {
    if (typeof o === 'string') return o;
    need(o && typeof o === 'object', 'an option is text or an object');
    need(short(o.label, 300), 'an option label is text, up to 300 characters');
    need(short(o.detail, MAX_DETAIL), `an option detail is text, up to ${MAX_DETAIL} characters`);
    return o.id ?? o.label;
  });
  need(
    ids.every((id) => isLine(id, MAX_OPTION_ID)),
    `an option id is one line, up to ${MAX_OPTION_ID} characters`,
  );
  need(new Set(ids).size === ids.length, 'option ids must differ');
  if (fixed)
    need(
      ids.every((id) => fixed.includes(id)),
      `a ${kind} question only takes details for: ${fixed.join(', ')}`,
    );
}

/** The fields the card deck added. A question without them is taken as it always was. */
export function checkQuestion(q) {
  if (!q || typeof q !== 'object') return;
  const { kind, unblocks, question, context } = q;
  need(unblocks === undefined || typeof unblocks === 'boolean', 'unblocks must be true or false');
  if (kind === undefined) return;
  need(KINDS.includes(kind), `kind must be one of: ${KINDS.join(', ')}`);
  if (kind === 'choice') return;
  need(isLine(question), `a ${kind} question is one line, up to 300 characters`);
  need(short(context, MAX_TEXT), `context is text, up to ${MAX_TEXT} characters`);
  if (kind === 'docupdate') checkDocUpdate(q);
  else checkOptions(q);
}

/**
 * An answer in the user's own words, as one line without `|`: a reader may keep answers as lines split by it.
 * `|` becomes `/`, so "a | b" still reads as two things; control characters and line breaks become spaces.
 */
export const oneLine = (text) =>
  text
    .replace(/\|/g, '/')
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .trim();

/** Checks a page entry and returns only the allowed fields. */
export function validate(entry) {
  need(entry && typeof entry === 'object' && !Array.isArray(entry), 'body must be an object');
  need(
    Object.keys(entry).every((k) => FIELDS.includes(k)),
    'unknown field',
  );
  const { type, itemId, optionId, ticketKey, action, text, sessionId, anyway, draftId } = entry;
  need(TYPES.includes(type), 'unknown type');
  for (const k of IDS) {
    const rule = LINES.includes(k) ? LINE : ID;
    need(entry[k] === undefined || (typeof entry[k] === 'string' && rule.test(entry[k])), `bad ${k}`);
  }
  need(text === undefined || (typeof text === 'string' && text.length <= MAX_TEXT), 'bad text');
  const { optionIds, maybe, other, rev, questionId, target, place } = entry;
  need(
    optionIds === undefined ||
      (Array.isArray(optionIds) &&
        optionIds.length > 0 &&
        optionIds.length <= MAX_OPTIONS &&
        new Set(optionIds).size === optionIds.length &&
        optionIds.every((id) => typeof id === 'string' && LINE.test(id))),
    'bad optionIds',
  );
  need(maybe === undefined || maybe === true, 'bad maybe');
  need(rev === undefined || (typeof rev === 'string' && ID.test(rev)), 'bad rev');
  need(
    [optionIds, maybe].every((v) => v === undefined) || type === 'decision',
    'only a decision carries optionIds or maybe',
  );
  need(rev === undefined || type === 'decision' || type === 'approve', 'only a decision or approval carries rev');
  need([optionId, optionIds, maybe].filter((v) => v !== undefined).length <= 1, 'one kind of answer at a time');
  // "Not sure" has to say which wording it was about, so that a new one asks again.
  need(!maybe || (questionId && rev), 'maybe needs questionId and rev');
  const said = Boolean(text?.trim());
  // Own words in place of the choices offered, so they answer one question and cannot be empty.
  need(other === undefined || (other === true && type === 'decision'), 'bad other');
  need(!other || (questionId && rev), 'other needs questionId and rev');
  need(!other || (optionId === undefined && !maybe), 'other goes alone or with optionIds');
  const words = other && oneLine(text ?? '');
  need(!other || words, 'other needs text');
  need(!other || words.length <= MAX_OTHER, `other takes up to ${MAX_OTHER} characters`);
  // Publishing names the page, and says which card and words were on screen.
  need(target === undefined || isWebUrl(target), 'bad target');
  need(place === undefined || (target && isLine(place)), 'bad place');
  need(!target || (type === 'approve' && questionId && rev && said), 'a target needs an approval with its question');
  if (type === 'message') need(said, 'a message needs text');
  const about = itemId || ticketKey;
  if (type === 'decision')
    need(
      about && (optionId || optionIds || maybe || said),
      'a decision needs itemId or ticketKey, and an option or text',
    );
  // An approval always names what it allows, so it can never be mistaken for an answer.
  if (type === 'approve') need(about && action, 'an approval needs itemId or ticketKey, and the action');
  else need(action === undefined, 'only an approval names an action');
  need(draftId === undefined || type === 'approve', 'only an approval names a draft');
  if (type === 'start') need(about || said, 'start needs itemId, ticketKey or text');
  if (['done', 'move', 'drop'].includes(type)) need(itemId, `${type} needs itemId`);
  if (type === 'review' || type === 'close') need(sessionId, `${type} needs sessionId`);
  else need(sessionId === undefined, 'only review and close name a session');
  need(anyway === undefined || (type === 'close' && anyway === true), 'bad anyway');
  const taken = other ? { ...entry, text: words } : entry;
  return Object.fromEntries(FIELDS.filter((k) => taken[k] !== undefined).map((k) => [k, taken[k]]));
}
