// Pure: what the page may send. Shared by the server and the demo that runs in the browser.
const TYPES = ['message', 'decision', 'approve', 'start', 'done', 'move', 'drop', 'review', 'close'];
/** Lines that settle an item or an old session; all are kept, however many messages followed. */
const LINES = ['optionId', 'questionId', 'action']; // one line of plain text
const IDS = ['itemId', 'ticketKey', 'agentId', 'sessionId', 'draftId', ...LINES];
const FIELDS = ['type', ...IDS, 'text', 'anyway'];
export const ID = /^[\w.:-]{1,64}$/;
export const LINE = /^\P{Cc}{1,300}$/u; // an option or question written as plain text is its own id
export const MAX_TEXT = 4000; // the page says so too: web/src/panels/text.ts

export class InputError extends Error {}
export const need = (ok, message) => {
  if (!ok) throw new InputError(message);
};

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
  const said = Boolean(text?.trim());
  if (type === 'message') need(said, 'a message needs text');
  const about = itemId || ticketKey;
  if (type === 'decision')
    need(about && (optionId || said), 'a decision needs itemId or ticketKey, and an option or text');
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
