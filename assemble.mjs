// Pure: everything that was read, turned into the Snapshot the page draws.
// Shared by the server and the demo that runs in the browser.
import { splitBackground } from './background.mjs';
import { openFollowups } from './followups.mjs';
import { closedIds, parsePending } from './pending.mjs';
import { readAnswers, toSnapshot, withFiled } from './snapshot.mjs';
import { build } from './tree.mjs';
import { arrange } from './work.mjs';

export function assemble({
  sessions,
  spend,
  lastIn,
  tracker = '',
  board,
  work,
  sessionList,
  followups,
  talk,
  roots,
  places = [],
  silentMs,
  hubName,
  refresh,
  problems = [],
  now,
}) {
  const split = splitBackground(build(sessions, { now: now(), roots, silentMs }), {
    sessions,
    places,
    lastIn,
    now: now(),
    hubName: hubName,
  });
  const nodes = arrange({
    nodes: split.nodes,
    groups: parsePending(tracker),
    closed: closedIds(tracker),
    board,
    work,
    followups: openFollowups(followups, talk?.answers ?? [], now()),
    answered: readAnswers(talk?.items ?? {}, withFiled(talk?.answers ?? [], sessionList, talk?.items)).done,
  });
  return toSnapshot({
    nodes,
    sessions,
    spend,
    background: split.background,
    sessionList,
    titles: board?.items,
    hubName: hubName,
    ...talk,
    boardAt: board?.at,
    workAt: work?.at,
    refresh,
    now: now(),
    problems,
  });
}
