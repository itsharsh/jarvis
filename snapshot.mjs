import { createHash } from 'node:crypto';
import { DOC_ACTIONS, KINDS, checkQuestion } from './entry.mjs';
import { closingNodes, closingSessions, filedFor } from './closing.mjs';
import { config } from './config.mjs';
import { budget, perTicket } from './cost.mjs';

// Pure: turns the arranged work and the message files into the Snapshot the page draws (shared/types.ts).
const STATUS = {
  working: 'live',
  idle: 'waiting',
  silent: 'idle',
  todo: 'idle',
  done: 'finished',
  failed: 'failed',
  off: 'none',
};
const KIND = { session: 'agent', finished: 'group' };
const STALE_MS = 10 * 60_000;
/** How far back a session's or agent's own steps count towards how busy it is. */
const PACE_MS = 60_000;
const SILENT = 'No activity for a while';

export const iso = (ms) => (Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : undefined);
const text = (v) => (typeof v === 'string' && v ? v : undefined);
/** What the inbox takes as one line. */
const line = (v) =>
  text(v)
    ?.replace(/\p{Cc}+/gu, ' ')
    .slice(0, 300);
/** Tells one draft from the next, so an approval of an edited text still says which draft it was for. */
const draftIdOf = (draft) => text(draft) && createHash('sha256').update(draft).digest('hex').slice(0, 16);
/** Whether an inbox line approves this action for an item or ticket. One with a target only publishes that text. */
export const approves = (a, id, action) =>
  a.type === 'approve' && !a.target && (a.itemId ?? a.ticketKey) === id && a.action === action;
/** Whether an inbox line publishes the text of this question, given that it is about its item. */
const publishes = (a, q) => a.type === 'approve' && Boolean(a.target) && a.questionId === q.id;
/** Whether an approval was given for this draft, as it is or edited. */
const isFor = (a, draft) =>
  (a.text ?? '').trim() === (draft ?? '').trim() || (a.draftId && a.draftId === draftIdOf(draft));
const https = (v) => (typeof v === 'string' && v.startsWith('https://') ? v : undefined);
/** Drops empty fields, so the payload stays small and the page can test with `in` or `?.`. */
export const only = (o) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ''));

const finishedWork = (d) =>
  only({
    id: d.id,
    label: d.title,
    kind: d.kind === 'shell' ? 'shell' : 'agent',
    status: d.status === 'failed' ? 'failed' : 'finished',
    model: d.model,
    tokens: d.tokens,
    startedAt: iso(d.startedAt),
    endedAt: iso(d.endedAt),
  });

function metaOf(n, now) {
  switch (n.kind) {
    case 'item':
      return {
        prio: n.prio,
        mins: n.mins || undefined,
        ask: n.ask,
        waiting: n.who,
        where: n.where,
        next: n.next,
        project: n.job,
        rank: n.rank,
        due: n.due,
        why: n.why,
        ticket: n.ticket,
        home: n.home,
        alike: n.alike,
      };
    case 'ticket':
      return { ticketStatus: n.note, related: n.related?.length ? n.related : undefined };
    case 'repo':
      return { mrStatus: n.mrStatus, mrUrl: https(n.mr) };
    case 'followups':
      return { count: n.count, note: n.note };
    case 'followup':
      return {
        note: n.note,
        why: n.why,
        ticket: n.ticket,
        remind: n.remind || undefined,
        followup: only({
          type: n.type,
          waitingFor: n.waitingFor,
          since: iso(n.since),
          age: n.age,
          checkedAt: iso(n.checkedAt),
          about: n.about,
          nudge: n.nudge,
        }),
      };
    case 'finished':
      return { count: n.list.length, note: n.note };
    case 'product':
    case 'vertical':
      return { count: n.count, mins: n.mins, note: n.note };
    default:
      return {
        step: n.step ? n.step.text || n.step.tool : undefined,
        model: n.model,
        tokens: n.tokens,
        pace: (n.status === 'working' && n.steps?.filter((s) => now - s.at < PACE_MS).length) || undefined,
        project: n.project,
        startedAt: iso(n.startedAt),
        endedAt: iso(n.endedAt),
        note: n.status === 'silent' ? SILENT : undefined,
      };
  }
}

/** Which agents the main session can pass a message to: its own, not another session's. */
function addresses(sessions, hubName) {
  const own = sessions.filter((s) => s.name === hubName).sort((a, b) => b.startedAt - a.startedAt)[0];
  const prefix = own && `a:${own.sessionId}:`;
  return (id) => (prefix && id.startsWith(prefix) ? id.slice(prefix.length) : undefined);
}

export function toSnapshot({
  nodes,
  sessions = [],
  hubName = 'Jarvis',
  messages = [],
  sessionList = null,
  titles = [],
  items = {},
  answers = messages.filter((m) => m.from === 'user'),
  boardAt = null,
  workAt = null,
  refresh = null, // whether the board is being read now, and why the last try failed
  problems = [],
  spend = { today: 0, agents: [] },
  background = [],
  limits = config,
  now,
}) {
  const agentId = addresses(sessions, hubName);
  const { asked, done } = readAnswers(items, withFiled(answers, sessionList, items));
  const closing = new Set(messages.filter((m) => m.type === 'done').map((m) => m.itemId));
  const started = new Set(messages.filter((m) => m.type === 'start').map((m) => m.itemId ?? m.ticketKey));

  const keys = new Set(nodes.filter((n) => n.kind === 'ticket').map((n) => n.itemId));
  const money = budget({ all: spend.today, tickets: perTicket(spend.agents, (k) => keys.has(k)) }, limits);

  const onBoard = new Set(titles.map((i) => i.id));

  const tree = nodes.map((n) => {
    const over = Boolean(n.endedAt) || n.kind === 'finished';
    const node = only({
      id: n.id,
      kind: n.id === 'quick' ? 'unblocks' : (KIND[n.kind] ?? n.kind),
      label: n.kind === 'ticket' ? n.name : n.title,
      status: STATUS[n.status] ?? 'none',
      dimmed: over,
      itemId: text(n.itemId),
      fromBoard: (n.kind === 'item' && onBoard.has(n.itemId)) || undefined,
      ticketKey: n.kind === 'ticket' ? n.itemId : undefined,
      url: https(n.url),
      agentId: n.kind === 'agent' ? agentId(n.id) : undefined,
      finished: n.list?.map((d) =>
        only({ ...finishedWork(d), agentId: d.kind === 'agent' ? agentId(d.id) : undefined }),
      ),
    });
    const meta = only({ ...metaOf(n, now), ...(n.kind === 'ticket' && money.ticket(n.itemId)) });
    if (n.note === 'nothing open' || (n.kind === 'repo' && n.status === 'todo')) node.status = 'none';
    if (n.id === 'quick') node.status = (n.needs ?? n.count) ? 'waiting' : 'none';
    if (n.kind === 'item' || n.kind === 'ticket') {
      const state = items[n.itemId]?.state;
      const answered = done.has(n.itemId) && state !== 'done';
      if (state === 'needs-you') node.status = 'waiting';
      if (answered && node.status === 'waiting') node.status = 'idle';
      if (answered && n.kind === 'item') meta.note = 'Jarvis is on it';
      if (state === 'working') node.status = 'live';
      if (state === 'done') node.status = 'finished';
      if (state === 'queued' || (started.has(n.itemId) && !state)) meta.note = 'Queued';
      if (closing.has(n.itemId)) node.status = 'closing';
    }
    return { ...node, parentId: n.parent, ...(Object.keys(meta).length && { meta }) };
  });

  // Starting an item starts work on its ticket, so that ticket's limit holds for it too.
  for (const t of tree) {
    const reason = t.kind === 'ticket' && t.meta?.blocked;
    if (!reason) continue;
    for (const n of tree)
      if (
        n.kind === 'item' &&
        (n.parentId === t.id || n.meta?.ticket === t.ticketKey || t.meta.related?.includes(n.id))
      )
        n.meta = { ...n.meta, ticketBlocked: reason };
  }

  const shared = (m) =>
    only({ id: m.id, at: iso(m.at), text: text(m.text), itemId: text(m.itemId), agentId: text(m.agentId) });
  const names = new Map([...titles, ...nodes.filter((n) => n.itemId)].map((i) => [i.itemId ?? i.id, i.title]));
  const closingList = closingSessions({
    sessions: sessionList,
    questions: questionsOf,
    answers,
    items,
    title: (id) => text(items[id]?.title) ?? names.get(id) ?? id,
  });
  tree.push(...closingNodes(closingList, nodes[0]?.id ?? 'hub'));

  const approvals = (itemId, i) => {
    const list = answers.filter((a) => approves(a, itemId, line(i.action)));
    return list.length
      ? list.map((a) =>
          only({
            at: iso(a.at),
            text: text(a.text),
            current: isFor(a, text(i.draft)) || undefined,
          }),
        )
      : undefined;
  };

  return {
    at: iso(now),
    nodes: tree,
    ...(closingList.length && { closing: closingList }),
    hidden: (nodes[0]?.hidden ?? []).map((t) => only({ ...t, url: https(t.url) })),
    prepared: Object.entries(items)
      .filter(([, i]) => i && typeof i === 'object')
      .map(([itemId, i]) =>
        only({
          itemId,
          questions: asked.get(itemId),
          action: line(i.action),
          draft: text(i.draft),
          draftId: draftIdOf(i.draft),
          approved: approvals(itemId, i),
        }),
      ),
    replies: messages.filter((m) => m.from === 'jarvis').map((m) => only({ ...shared(m), inReplyTo: text(m.replyTo) })),
    sent: messages
      .filter((m) => m.from === 'user')
      .map((m) =>
        only({
          ...shared(m),
          type: m.type,
          optionId: text(m.optionId),
          optionIds: Array.isArray(m.optionIds) ? m.optionIds : undefined,
          maybe: m.maybe === true ? true : undefined,
          rev: text(m.rev),
          questionId: text(m.questionId),
          action: text(m.action),
          target: text(m.target),
          place: text(m.place),
          ticketKey: text(m.ticketKey),
          sessionId: text(m.sessionId),
          anyway: m.anyway === true ? true : undefined,
        }),
      ),
    spend: only(money.day),
    background,
    problems,
    ...(boardAt && { boardAt: iso(boardAt) }),
    boardStale: Boolean(refresh?.error) || (Boolean(boardAt) && now - boardAt > STALE_MS),
    ...(workAt && { ticketsAt: iso(workAt) }),
    ...(refresh && { refresh }),
  };
}

const LINE_TYPE = { option: 'decision', move: 'move', drop: 'drop' };
const SETTLED = { move: 'Move it to a ticket or the Action board', drop: 'Drop it' };

/** The page's answers together with the decisions already filed in sessions.json, oldest first. */
export function withFiled(answers, sessionList, items = {}) {
  const filed = (sessionList ?? []).flatMap((s) =>
    Object.entries(s.decided)
      .flatMap(([itemId, v]) => filedFor(v).map((d) => ({ ...d, itemId })))
      .filter((d) => LINE_TYPE[d.choice])
      .map((d) => ({
        type: LINE_TYPE[d.choice],
        itemId: d.itemId,
        questionId: d.questionId ?? questionsOf(items[d.itemId])?.[0]?.id,
        optionId: d.optionId,
        optionIds: d.optionIds,
        text: d.note,
        at: Number(d.at) || Date.parse(d.at) || 0,
      })),
  );
  return [...answers, ...filed].sort((a, b) => a.at - b.at);
}

/**
 * What Jarvis asks about each item with the answer already sent, and which items are left with nothing
 * for the user to do: every question answered, and any action approved.
 */
export function readAnswers(items, answers) {
  const asked = new Map();
  const done = new Set();
  // Moving or dropping settles an item, whether or not anything was asked about it.
  const ids = new Set([...Object.keys(items), ...answers.filter((a) => SETTLED[a.type]).map((a) => a.itemId)]);
  for (const itemId of ids) {
    const item = items[itemId] ?? {};
    if (typeof item !== 'object') continue;
    const mine = answers.filter((a) => (a.itemId ?? a.ticketKey) === itemId);
    const list = questionsOf(item);
    const settled = mine.findLast((a) => (a.type === 'decision' && !a.maybe) || SETTLED[a.type]);
    const moved = settled && SETTLED[settled.type];
    const questions = list?.map((q) => {
      if (moved)
        return { ...q, answer: said({ at: settled.at, text: [moved, settled.text].filter(Boolean).join('. ') }) };
      const last = mine.findLast(
        (a) =>
          publishes(a, q) ||
          (a.type === 'decision' &&
            // A line that names no question can only be trusted with an option of the only one asked.
            (a.questionId ? a.questionId === q.id : list.length === 1 && q.options?.some((o) => o.id === a.optionId))),
      );
      if (!last) return q;
      if (last.type === 'approve') return { ...q, answer: said({ ...last, optionId: 'publish' }) };
      // "Not sure" takes no side and takes back an earlier answer. It stands until the question is changed.
      if (last.maybe) return last.rev === q.rev ? { ...q, maybe: said(last) } : q;
      return { ...q, answer: said(last) };
    });
    asked.set(itemId, questions);
    const action = line(item.action);
    const approved = mine.some((a) => approves(a, itemId, action) && isFor(a, text(item.draft)));
    if (moved || (questions?.every((q) => q.answer) && (!action || approved))) done.add(itemId);
  }
  return { asked, done };
}

const said = ({ at, optionId, optionIds, text: words }) =>
  only({
    at: iso(at),
    optionId: text(optionId),
    optionIds: Array.isArray(optionIds) ? optionIds : undefined,
    text: text(words),
  });

const CHANGED = 'Jarvis has changed this question; check it again';
const ANSWERED = 'you have already answered this';

/** Why a text cannot be published; nothing when all that was on the card is what is filed now. */
export function refusePublish(items, answers, { itemId, ticketKey, questionId, rev, action, target }) {
  const id = itemId ?? ticketKey;
  const q = readAnswers({ [id]: items[id] }, answers)
    .asked.get(id)
    ?.find((x) => x.id === questionId);
  const offered = q?.doc && q.options.some((o) => o.id === 'publish');
  if (!offered || rev !== q.rev || action !== q.doc.action || target !== q.doc.target.url) return CHANGED;
  return q.answer ? ANSWERED : undefined;
}

/** Why a decision does not fit what is asked now; nothing when it does. */
export function refuseAnswer(
  items,
  { itemId, ticketKey, questionId, optionId, optionIds, maybe, other, rev },
  answers = [], // given to refuse a second word on a text that was published
) {
  const ids = optionIds ?? (optionId ? [optionId] : []);
  if (!ids.length && !maybe && !rev && !questionId) return undefined; // words alone, about the item
  const list = questionsOf(items[itemId ?? ticketKey]) ?? [];
  const q = questionId ? list.find((x) => x.id === questionId) : list.length === 1 ? list[0] : undefined;
  if (!q || (rev && rev !== q.rev)) return CHANGED;
  if (answers.some((a) => (a.itemId ?? a.ticketKey) === (itemId ?? ticketKey) && publishes(a, q))) return ANSWERED;
  if (maybe) return q.kind === 'yesnomaybe' ? undefined : CHANGED;
  if (other && q.doc) return CHANGED; // a text to publish has only its own buttons
  if (optionIds && q.kind !== 'multi') return CHANGED;
  // "maybe" is never a choice: it is sent as \`maybe: true\`. Nor is "publish": it takes an approval.
  const known = (id) =>
    q.options?.some((o) => o.id === id) && !(q.kind === 'yesnomaybe' && id === 'maybe') && !(q.doc && id === 'publish');
  return ids.every(known) ? undefined : CHANGED;
}

/** What a document update shows; nothing for any other question, or one written by hand that does not hold up. */
function docOf(q) {
  if (q.kind !== 'docupdate') return undefined;
  try {
    checkQuestion(q);
  } catch {
    return undefined;
  }
  const { target, current, proposed, note, place } = q;
  return only({
    target: { title: target.title, url: target.url },
    current,
    proposed: proposed.replace(/\r\n?/g, '\n'), // as a text box shows it, so what is sent is what was seen
    note,
    place,
    action: `${DOC_ACTIONS.publish} to “${target.title}”`,
  });
}

const docOptions = ({ actions = Object.keys(DOC_ACTIONS) }) => ({
  options: actions.map((id) => ({ id, label: DOC_ACTIONS[id] })),
});

/** One `question` on the entry itself, or several in `questions`; each is told apart by its id or its words. */
function questionsOf(item) {
  if (!item || typeof item !== 'object') return undefined;
  const list = [item, ...(Array.isArray(item.questions) ? item.questions : [])].filter((q) => text(q?.question));
  if (!list.length) return undefined;
  return list.map((q) => {
    const doc = docOf(q);
    const kind = !['choice', 'docupdate'].includes(q.kind) && KINDS.includes(q.kind) ? q.kind : undefined;
    const asked = only({
      id: line(String((q !== item && q.id) || q.question)),
      question: q.question,
      context: text(q.context),
      kind,
      unblocks: q.unblocks === true || undefined,
      doc,
      options: optionsOf(doc ? docOptions(q) : kind === 'yesno' || kind === 'yesnomaybe' ? fixedOptions(q, kind) : q),
    });
    // Tells one wording from the next, so that an answer is never taken for words the user did not see.
    const rev = createHash('sha256')
      .update(JSON.stringify([asked, item.action, item.draft]))
      .digest('hex')
      .slice(0, 16);
    return { ...asked, rev };
  });
}

/** A yes/no question brings its own options; the entry may only add a line to each. */
function fixedOptions({ options, recommended }, kind) {
  const given = Array.isArray(options) ? options : [];
  const all = [['yes', 'Yes'], ['no', 'No'], ...(kind === 'yesnomaybe' ? [['maybe', 'Maybe, tell me more']] : [])];
  return {
    recommended,
    options: all.map(([id, label]) => {
      const own = given.find((o) => o?.id === id);
      return { id, label, detail: own?.detail, recommended: id !== 'maybe' && own?.recommended };
    }),
  };
}

/** Options may be plain strings or objects; `recommended` may name one, or be set on it. */
function optionsOf({ options, recommended }) {
  if (!Array.isArray(options) || !options.length) return undefined;
  return options.filter(Boolean).map((o) => {
    const { id, label, detail, recommended: own } = typeof o === 'string' ? { id: o, label: o } : o;
    return only({
      id: String(id ?? label),
      label: String(label ?? id),
      detail: text(detail),
      recommended: own === true || recommended === (id ?? label) || undefined,
    });
  });
}
