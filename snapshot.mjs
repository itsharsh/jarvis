import { createHash } from 'node:crypto';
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
/** Whether an inbox line approves this action for an item or ticket. */
export const approves = (a, id, action) =>
  a.type === 'approve' && (a.itemId ?? a.ticketKey) === id && a.action === action;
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
          questionId: text(m.questionId),
          action: text(m.action),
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
    const settled = mine.findLast((a) => a.type === 'decision' || SETTLED[a.type]);
    const moved = settled && SETTLED[settled.type];
    const questions = list?.map((q) => {
      const sent = moved
        ? { at: settled.at, text: [moved, settled.text].filter(Boolean).join('. ') }
        : mine.findLast(
            (a) =>
              a.type === 'decision' &&
              // A line that names no question can only be trusted with an option of the only one asked.
              (a.questionId ? a.questionId === q.id : list.length === 1 && q.options?.some((o) => o.id === a.optionId)),
          );
      return sent
        ? { ...q, answer: only({ at: iso(sent.at), optionId: text(sent.optionId), text: text(sent.text) }) }
        : q;
    });
    asked.set(itemId, questions);
    const action = line(item.action);
    const approved = mine.some((a) => approves(a, itemId, action) && isFor(a, text(item.draft)));
    if (moved || (questions?.every((q) => q.answer) && (!action || approved))) done.add(itemId);
  }
  return { asked, done };
}

/** One `question` on the entry itself, or several in `questions`; each is told apart by its id or its words. */
function questionsOf(item) {
  if (!item || typeof item !== 'object') return undefined;
  const list = [item, ...(Array.isArray(item.questions) ? item.questions : [])].filter((q) => text(q?.question));
  if (!list.length) return undefined;
  return list.map((q) =>
    only({
      id: line(String((q !== item && q.id) || q.question)),
      question: q.question,
      context: text(q.context),
      options: optionsOf(q),
    }),
  );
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
