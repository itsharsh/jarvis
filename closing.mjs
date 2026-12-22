// Pure: the old sessions waiting to be settled and closed, from sessions.json and the answers on the page.
const text = (v) => (typeof v === 'string' && v ? v : undefined);
const time = (v) => Number(v) || Date.parse(v) || 0;
const only = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const CHOICES = { decision: 'option', move: 'move', drop: 'drop' };

/** Publishing a text is an approval, but it answers its question like any option, and for good. */
const publishes = (a) => a.type === 'approve' && Boolean(a.target);
const choiceOf = (a) => (publishes(a) ? 'option' : CHOICES[a.type]);
const idOf = (a) => a.itemId ?? a.ticketKey;

/** The filed decisions about an item: one, or a list when several questions were asked. */
export const filedFor = (v) => [v].flat().filter((d) => d && typeof d === 'object');

/** The answer in an inbox line, if it answers something that is asked about the item now. */
function answer(line, asked) {
  const choice = choiceOf(line);
  if (choice !== 'option') return { choice, note: text(line.text), at: line.at };
  if (line.maybe) return undefined; // "not sure" decides nothing
  // A line that names no question can only be trusted when there is just one.
  const question = line.questionId ? asked.find((q) => q.id === line.questionId) : asked.length < 2 && asked[0];
  if (!question) return undefined;
  // Checked against what was offered when it was sent; the server takes no other answer since.
  if (publishes(line))
    return only({
      choice,
      questionId: question.id,
      optionId: 'publish',
      approved: true,
      note: text(line.text),
      at: line.at,
    });
  const picked = line.optionIds ?? (line.optionId ? [line.optionId] : []);
  if (picked.length ? !picked.every((id) => question.options?.some((o) => o.id === id)) : !text(line.text))
    return undefined;
  const { optionId, optionIds, at } = line;
  return only({ choice, questionId: question.id, optionId, optionIds, note: text(line.text), at });
}

/**
 * What stands for each question about an item: the newest answer, except that one already acted on can no
 * longer change. Moving or dropping settles the whole item, so it comes back once.
 */
function settle(asked, filed, lines) {
  const [first] = asked;
  const own = filedFor(filed).map((d) => ({
    ...d,
    at: time(d.at),
    // Filed without a question: the first one was the only one the page asked.
    questionId: asked.length > 1 ? (d.questionId ?? first.id) : first?.id,
  }));
  const all = [...lines.map((a) => answer(a, asked)).filter(Boolean), ...own].sort((a, b) => a.at - b.at);
  const newest = all.at(-1);
  const whole = newest && newest.choice !== 'option' ? newest : undefined;
  const about = (question) => (d) => d.choice !== 'option' || d.questionId === question?.id;
  const steps = (asked.length ? asked : [undefined]).map((question) => {
    const mine = all.filter(about(question));
    const last = whole ?? mine.findLast((d) => d.approved) ?? mine.findLast((d) => d.choice === 'option');
    const decision = mine.findLast((d) => d.result) ?? last;
    return { question, decision: decision && only({ ...decision, questionId: undefined }) };
  });
  const kept = steps.some((s) => s.decision?.result && s.decision.choice === 'option');
  return whole && !kept ? steps.slice(0, 1) : steps;
}

/** Where a session stands once the page's lines are counted with what is filed. */
function standing(session, items, answers) {
  const mine = answers.filter((a) => choiceOf(a) && !a.maybe && session.itemIds.includes(idOf(a)));
  const asks = answers.filter((a) => a.sessionId === session.id);
  const changed = Math.max(0, ...mine.map((a) => a.at));
  const undecided = items.some((i) => !i.decision);
  const { check, decided } = session;
  // A check says nothing about an answer given after it.
  const ready = !undecided && session.state === 'ready' && Boolean(check) && changed <= check.at;
  const closed = session.state === 'closed' || (ready && asks.some((a) => a.type === 'close' && a.at > check.at));
  const asked = asks.some((a) => a.type === 'review' && a.at >= changed);
  const underWay =
    session.state === 'checking' && mine.every((a) => filedFor(decided[idOf(a)]).some((d) => a.at <= time(d.at)));
  return only({
    state: undecided ? 'open' : ready ? 'ready' : 'checking',
    closed,
    review: !undecided && !ready && !closed && !asked && !underWay ? true : undefined,
    check: ready ? { ok: check.ok, notes: check.notes } : undefined,
    summary: ready && session.summary?.length ? session.summary : undefined,
  });
}

/**
 * @param sessions sessions.json, already parsed
 * @param questions the questions Jarvis prepared for an item id
 * @param answers what the user sent from the page, oldest first
 */
export function closingSessions({ sessions, questions, answers = [], items = {}, title }) {
  return (sessions ?? []).map((s) => {
    const list = s.itemIds.flatMap((itemId) => {
      const lines = answers.filter((a) => idOf(a) === itemId && choiceOf(a));
      return settle(questions(items[itemId]) ?? [], s.decided[itemId], lines).map(({ question, decision }) =>
        only({
          itemId,
          title: title(itemId),
          questionId: question?.id,
          question: question?.question,
          context: question?.context,
          kind: question?.kind === 'multi' ? 'multi' : undefined,
          // A session is decided here and now, so "not sure" is not offered in it. Nor is publishing: it is an approval.
          options:
            question?.kind === 'yesnomaybe'
              ? question.options.filter((o) => o.id !== 'maybe')
              : question?.doc
                ? question.options.filter((o) => o.id !== 'publish')
                : question?.options,
          action: text(items[itemId]?.action),
          decision,
        }),
      );
    });
    return { id: s.id, title: s.title, ...standing(s, list, answers), items: list };
  });
}

/** How many decisions a session still needs: one for each question about each item. */
export const left = (session) => session.items.filter((i) => !i.decision).length;

/** What waits for the user: each open decision, else the click that checks or closes it; nothing during a check. */
const due = (s) => left(s) || (s.state === 'checking' && !s.review ? 0 : 1);

/** A branch with one node per session that is not closed; nothing when there is none. */
export function closingNodes(sessions, hubId) {
  const open = sessions.filter((s) => !s.closed);
  if (!open.length) return [];
  const branch = { id: 'sessions', kind: 'sessions', label: 'Sessions to close', parentId: hubId };
  const total = open.reduce((n, s) => n + due(s), 0);
  return [
    {
      ...branch,
      status: 'none',
      dimmed: false,
      meta: {
        count: open.length,
        note: `${open.length} open${total ? ` · ${total} ${total === 1 ? 'needs' : 'need'} you` : ''}`,
      },
    },
    ...open.map((s) => ({
      id: `close:${s.id}`,
      kind: 'session',
      label: s.title,
      parentId: 'sessions',
      status: due(s) ? 'waiting' : 'none',
      dimmed: false,
      meta: {
        note: left(s)
          ? `${left(s)} to decide`
          : s.state === 'ready'
            ? 'ready to close'
            : due(s)
              ? 'all decided'
              : 'checking',
      },
    })),
  ];
}
