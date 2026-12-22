// Pure: what the page may send. Shared by the server and the demo that runs in the browser.
const TYPES = ['message', 'decision', 'approve', 'start', 'done', 'move', 'drop', 'review', 'close'];
const LINES = ['optionId', 'questionId', 'action']; // one line of plain text
const IDS = ['itemId', 'ticketKey', 'agentId', 'sessionId', 'draftId', ...LINES];
const FIELDS = ['type', ...IDS, 'optionIds', 'maybe', 'rev', 'text', 'anyway'];
export const ID = /^[\w.:-]{1,64}$/;
export const LINE = /^\P{Cc}{1,300}$/u; // an option or question written as plain text is its own id
export const MAX_TEXT = 4000; // the page says so too: web/src/panels/text.ts
export const KINDS = ['choice', 'yesno', 'yesnomaybe', 'multi'];
const MAX_OPTIONS = 12; // of a multi question
const MAX_OPTION_ID = 80; // so that every one of them fits in one answer
const MAX_DETAIL = 600;

export class InputError extends Error {}
export const need = (ok, message) => {
  if (!ok) throw new InputError(message);
};

const isLine = (v, max = 300) => typeof v === 'string' && LINE.test(v) && v.trim() !== '' && v.length <= max;
const short = (v, max) => v === undefined || (typeof v === 'string' && v.length <= max);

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
  checkOptions(q);
}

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
  const { optionIds, maybe, rev, questionId } = entry;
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
  return Object.fromEntries(FIELDS.filter((k) => entry[k] !== undefined).map((k) => [k, entry[k]]));
}
