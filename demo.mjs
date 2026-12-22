// A made-up board for showing the console: `npm run demo`. Everything here is invented and held in memory,
// and it takes the place of every file the console would read or write.
import { validate } from './entry.mjs';

/** The story starts over after this long. */
export const LOOP_MS = 18_000;
const ROOT = '/demo/projects';
const HUB = 'demo-hub';

const PRODUCTS = [
  ['Tide Clock', 'TIDE', [4, 'Show the next high tide on the home screen'], [7, 'Keep a day of forecast offline']],
  ['Moss Lamp', 'LAMP', [3, 'Fade in slowly at sunrise'], [9, 'Dim when the room is empty']],
  ['Chess Shelf', 'CHESS', [2, 'Pick a puzzle to match the rating'], [5, 'Add a dark board']],
  ['Paper Comet', 'NOTE', [6, 'Search the words inside sketches'], [8, 'Save a page as a picture']],
];

// Each agent: id, parent agent, what it was asked, when it starts and ends (seconds into the loop), its steps.
const AGENTS = [
  [
    'tide',
    null,
    'TIDE-4 next high tide',
    0,
    null,
    ['Reading the screen layout', 'Adding the tide row', 'Running the tests'],
  ],
  [
    'lamp',
    null,
    'LAMP-3 sunrise fade',
    0,
    12,
    ['Measuring the light curve', 'Easing the first minutes', 'Checking on the lamp'],
  ],
  ['chess', null, 'CHESS-2 puzzle by rating', 2, null, ['Sorting the puzzles', 'Trying a few ratings']],
  ['tide-test', 'tide', 'Write the missing tests', 3.5, 14, ['Listing the edge cases', 'Testing a spring tide']],
  ['note', null, 'NOTE-6 search in sketches', 5, null, ['Indexing sample pages', 'Ranking the matches']],
  ['tide-check', 'tide', 'Review the tide row', 6.5, 9.5, ['Reading the change']],
  ['chess-art', 'chess', 'Draw the puzzle card', 8, null, ['Laying out the card', 'Checking it on a phone']],
  ['offline', null, 'TIDE-7 offline forecast', 10, null, ['Choosing what to keep', 'Writing the cache']],
  ['dim', null, 'LAMP-9 empty room', 13, null, ['Reading the sensor notes']],
];

const BOARD = [
  { id: 'D1', title: 'Choose the sunrise colour', ticket: 'LAMP-3', quick: true, mins: 2, prio: 'P1' },
  { id: 'D2', title: 'Try the tide row on your phone', ticket: 'TIDE-4', quick: true, mins: 5, prio: 'P2' },
  { id: 'D3', title: 'Name the dark board theme', ticket: 'CHESS-5', quick: true, mins: 3, prio: 'P3' },
];

const QUESTIONS = {
  D1: {
    state: 'needs-you',
    question: 'Which colour should the sunrise start from?',
    context: 'The lamp begins almost dark, so the first colour sets the mood.',
    options: ['Deep amber', 'Soft rose'],
    recommended: 'Deep amber',
  },
};

const json = (value) => Promise.resolve(JSON.stringify(value));
const tickets = (key, list) =>
  list.map(([n, title]) => ({
    key: `${key}-${n}`,
    title,
    status: 'In Progress',
    inSprint: true,
    items: [],
    repos: [],
  }));

/** `now` is the clock; the story is told from the moment the demo starts. */
const REPLY =
  'This is a demo with made-up projects, so nothing is done with that. Jarvis answers when it runs on your computer.';

export function createDemo({ now = Date.now } = {}) {
  const began = now();
  const sent = [];
  /** Where the story is: when this round began, and the seconds since. */
  const clock = () => {
    const t = (now() - began) % LOOP_MS;
    return { from: now() - t, t: t / 1000 };
  };

  function digest(from, t, start, steps) {
    const each = 3; // seconds a step stays
    const taken = Math.max(1, Math.floor((t - start) / 1.5) + 1);
    return {
      model: 'claude-sonnet-5-6',
      tokens: Math.round(4000 + (t - start) * 2300),
      cwd: ROOT,
      steps: Array.from({ length: Math.min(taken, 12) }, (_, i) => ({
        at: from + (start + i * 1.5) * 1000,
        tool: 'Bash',
        text: steps[Math.floor((i * 1.5) / each) % steps.length],
      })),
      shells: [],
      ended: {},
      heard: {},
    };
  }

  async function scan() {
    const { from, t } = clock();
    const agents = AGENTS.filter(([, , , start]) => t >= start).map(
      ([id, parentId, description, start, end, steps]) => {
        const over = end !== null && t >= end;
        return {
          id,
          parentId,
          type: 'dev',
          description,
          finished: over,
          startedAt: from + start * 1000,
          lastActivity: over ? from + end * 1000 : now(),
          digest: digest(from, Math.min(t, end ?? t), start, steps),
        };
      },
    );
    const hub = {
      sessionId: HUB,
      name: 'Jarvis',
      status: 'busy',
      kind: 'bg',
      cwd: ROOT,
      startedAt: from,
      lastActivity: now(),
      digest: digest(from, t, 0, ['Handing out the work', 'Checking what came back']),
      agents,
    };
    const usd = (a) => Math.round((now() - a.startedAt) / 100) / 100;
    return {
      sessions: [hub],
      problems: [],
      lastIn: {},
      spend: { today: 4.2, agents: agents.map((a) => ({ titles: [a.description], usd: usd(a), today: usd(a) })) },
    };
  }

  const FILES = {
    'board.json': () => ({ at: clock().from, items: BOARD }),
    'work.json': () => ({
      at: clock().from,
      products: PRODUCTS.map(([name, key, ...list]) => ({
        name,
        verticals: [{ name, match: [], items: [], tickets: tickets(key, list) }],
      })),
    }),
    'followups.json': () => ({
      at: clock().from,
      items: [{ id: 'F1', kind: 'reply', title: 'Icon sketches for the lamp', waitingFor: 'A designer' }],
    }),
  };

  return {
    roots: [ROOT],
    scan,
    readData: (name) => (FILES[name] ? json(FILES[name]()) : Promise.resolve(null)),
    // What is sent from the page stays in memory and is gone when the demo stops.
    channel: {
      async read({ since = 0 } = {}) {
        const messages = sent.filter((m) => m.at > since).slice(-50);
        return { messages, answers: messages.filter((m) => m.type !== 'message'), items: QUESTIONS };
      },
      async append(entry) {
        const record = { id: globalThis.crypto.randomUUID(), at: now(), ...validate(entry) };
        sent.push({ ...record, from: 'user' });
        // Nobody is listening in a demo, so it says so instead of leaving the visitor waiting.
        sent.push({
          id: globalThis.crypto.randomUUID(),
          at: record.at,
          type: 'message',
          from: 'jarvis',
          replyTo: record.id,
          text: REPLY,
        });
        return record;
      },
    },
  };
}
