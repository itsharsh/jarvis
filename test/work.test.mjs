import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseBoard, parseWork } from '../data.mjs';
import { readAnswers, toSnapshot } from '../snapshot.mjs';
import { arrange, isShown, names, shortTitle } from '../work.mjs';

// Synthetic data only.
const NOW = 1_800_000_000_000;
const task = (id, extra) => ({
  id,
  title: id,
  ask: '',
  who: 'Someone',
  where: 'chat',
  prio: 'p2',
  mins: 5,
  next: 'reply',
  kind: 'task',
  quick: false,
  ...extra,
});
const GROUPS = [
  { title: 'Needs a decision', items: [{ id: 'A1', text: 'tracker words' }] },
  {
    title: 'Garden',
    items: [
      { id: 'S1.1', text: 'dig' },
      { id: '', text: 'paint the shed' },
    ],
  },
];
const BOARD = {
  at: NOW,
  items: [
    task('A1', { title: 'board words', prio: 'p3' }),
    task('A2', { prio: 'p1' }),
    task('A3', { quick: true, mins: 9 }),
    task('A4', { quick: true, mins: 2 }),
  ],
};
const WORK = parseWork(
  JSON.stringify({
    products: [
      {
        name: 'Zoo',
        verticals: [
          {
            name: 'Gates',
            match: ['key card'],
            items: ['A3', 'S9.9'],
            tickets: [
              {
                key: 'AB-7',
                title: 'New lock',
                status: 'In Progress',
                url: 'https://x.example/AB-7',
                items: ['A1', 'A2'],
                repos: [
                  { name: 'org/lock-api', url: 'javascript:alert(1)', mr: null, mrStatus: null },
                  { name: 'org/door', mr: 'https://x.example/3', mrStatus: 'draft' },
                ],
              },
              { key: 'AB-8', title: 'Old', status: 'Done', items: [], repos: [] },
            ],
          },
          { name: 'Paths' },
        ],
      },
      { name: 'Garden', verticals: [{ name: 'Beds', match: ['plant pot'], items: ['A3', 'S1.1'] }] },
    ],
  }),
);

const hub = { id: 's:sess', parent: null, kind: 'session', title: 'Jarvis', status: 'working', startedAt: 1 };
const agent = (id, title, extra) => ({
  id: `a:sess:${id}`,
  parent: 's:sess',
  kind: 'agent',
  title,
  type: 'dev',
  status: 'working',
  startedAt: NOW - 1000,
  lastActivity: NOW,
  endedAt: null,
  repo: null,
  ...extra,
});
const past = { status: 'done', endedAt: NOW - 9e6 };
const grown = (agents = [], extra = {}) =>
  arrange({ nodes: [hub, ...agents], groups: GROUPS, board: BOARD, work: WORK, closed: ['S1.2'], ...extra });
const get = (list, id) => list.find((n) => n.id === id);
const inside = (list, id) => list.filter((n) => n.parent === id).map((n) => n.id);

test('products, verticals, tickets and repositories nest, and every open item has one place', () => {
  const list = grown();
  assert.deepEqual(inside(list, 'hub'), ['quick', 'board', 'p:Zoo', 'p:Garden', 'p:Not sorted']);
  assert.deepEqual(inside(list, 'quick'), ['i:A4', 'i:A3']); // shortest first
  assert.deepEqual(inside(list, 'board'), ['i:A2', 'i:A1']); // by priority
  assert.deepEqual(inside(list, 'p:Zoo'), ['v:Zoo/Gates']); // the empty vertical is left out
  assert.deepEqual(inside(list, 'v:Zoo/Gates'), ['t:AB-7']); // the finished ticket is gone
  assert.deepEqual(inside(list, 't:AB-7'), ['r:AB-7/org/lock-api', 'r:AB-7/org/door']);
  assert.deepEqual(get(list, 't:AB-7').related, ['i:A1', 'i:A2']);
  assert.deepEqual(inside(list, 'v:Garden/Beds'), ['i:S1.1']);
  assert.deepEqual(inside(list, 'p:Not sorted').sort(), ['i:paint the shed']);
  assert.deepEqual([get(list, 'i:A1').title, get(list, 'i:A1').needsYou], ['board words', true]);
  assert.deepEqual(
    ['quick', 'board', 'p:Zoo'].map((id) => get(list, id).note),
    ['2 open · 11 min', '2 open · 1 needs you', '1 open'],
  );
  const seen = new Set([null]);
  for (const n of list) {
    assert.ok(seen.has(n.parent) && !seen.has(n.id), n.id); // parents first, no id twice
    seen.add(n.id);
  }
});

test('every item has a short title, never only its id, and keeps its full words', () => {
  const long = 'Repaint the north fence before spring (two coats, and check that the gate still closes afterwards)';
  const items = [
    task('A5', { title: long }),
    task('A6', { title: 'A6', ask: 'Which paint?' }),
    task('A7', { title: '' }),
  ];
  const { nodes } = toSnapshot({
    nodes: grown([], { board: { at: NOW, items: items.map((i) => ({ ...i, next: '' })) } }),
    now: NOW,
  });
  const item = (id) => nodes.find((n) => n.itemId === id);
  assert.deepEqual(
    ['A5', 'A6', 'A7'].map((id) => item(id).label),
    ['Repaint the north fence before spring', 'Which paint?', 'Untitled item'],
  );
  assert.equal(item('A5').meta.ask, long);
  for (const n of nodes.filter((x) => x.kind === 'item'))
    assert.ok(n.label && n.label !== n.itemId && n.label.length <= 70);
  assert.equal(shortTitle('word '.repeat(30)), `${'word '.repeat(14).trim()}…`);
  assert.equal(shortTitle('x'.repeat(90)).length, 70);
});

test('quick unblocks holds only the items the board marks quick', () => {
  const list = grown();
  const quick = list.filter((n) => n.parent === 'quick');
  assert.deepEqual(quick.map((n) => n.itemId).sort(), ['A3', 'A4']);
  assert.equal(get(list, 'quick').count, 2);
  const none = grown([], { board: { at: NOW, items: BOARD.items.map((i) => ({ ...i, quick: false })) } });
  assert.deepEqual([inside(none, 'quick'), get(none, 'quick').count], [[], 0]);
});

test('each branch counts its own open items and tickets, and a product is the sum of its verticals', () => {
  const work = structuredClone(WORK);
  work[0].verticals[0].tickets[1].items = ['S1.1']; // a finished ticket leaves its open item to the vertical
  const list = grown([], { work });
  const count = (id) => get(list, id).count;
  assert.equal(get(list, 'i:S1.1').parent, 'v:Zoo/Gates');
  assert.deepEqual(['quick', 'board', 'v:Zoo/Gates', 'p:Zoo', 'p:Not sorted'].map(count), [2, 2, 2, 2, 1]);
  assert.equal(get(list, 'p:Garden'), undefined); // its only item went with the ticket
});

test('a ticket is on the map when it is in progress or in the sprint, and not finished', () => {
  const cases = [
    ['Backlog', true, 'todo', true],
    ['Backlog', false, 'todo', false],
    ['Review', false, 'inprogress', true],
    ['Open', false, 'todo', false],
    ['Released', true, 'done', false],
    ['Approved', true, 'inprogress', false],
    // Without either field only the status decides.
    ['Open', undefined, undefined, true],
    ['Backlog', undefined, undefined, false],
    ['To Do', undefined, undefined, false],
    ['Done', undefined, undefined, false],
    ['Approved', undefined, undefined, false],
  ];
  for (const [status, inSprint, statusCategory, want] of cases)
    assert.equal(isShown({ status, inSprint, statusCategory }), want, `${status} ${inSprint} ${statusCategory}`);
  const raw = { key: 'K-1', status: 'Open', inSprint: false, statusCategory: 'inprogress' };
  const [{ verticals }] = parseWork(
    JSON.stringify({ products: [{ name: 'P', verticals: [{ name: 'V', tickets: [raw] }] }] }),
  );
  assert.deepEqual([verticals[0].tickets[0].inSprint, verticals[0].tickets[0].statusCategory], [false, 'inprogress']);
});

test('no open item disappears, whichever tickets are hidden', () => {
  const work = structuredClone(WORK);
  Object.assign(work[0].verticals[0].tickets[0], { items: ['A1', 'S1.1'], inSprint: false, statusCategory: 'todo' });
  work[1].verticals[0].items = [];
  const list = grown([], { work });
  const s = toSnapshot({ nodes: list, now: NOW });
  const ids = [...BOARD.items.map((i) => i.id), 'S1.1', undefined].sort(); // undefined: the item without an id
  assert.deepEqual(
    s.nodes
      .filter((n) => n.kind === 'item')
      .map((n) => n.itemId)
      .sort(),
    ids,
  );
  assert.equal(get(list, 'i:S1.1').parent, 'v:Zoo/Gates');
  assert.deepEqual(
    s.hidden.map((t) => t.key),
    ['AB-7', 'AB-8'],
  );
  // An item that a hidden and a shown ticket share stays with the shown one.
  work[0].verticals[0].tickets.push({ key: 'AB-9', title: 'Hinge', status: 'Open', items: ['S1.1'], repos: [] });
  assert.equal(get(grown([], { work }), 'i:S1.1').parent, 't:AB-9');
});

test('board items stay two levels from the hub: their agents go to the ticket, the vertical or the hub', () => {
  const list = grown([agent('t', 'Do A1'), agent('v', 'Do A3', past), agent('n', 'Do A4')]);
  assert.deepEqual(
    ['t', 'v', 'n'].map((id) => get(list, `a:sess:${id}`).parent),
    ['t:AB-7', 'v:Zoo/Gates', 'hub'],
  );
  for (const i of BOARD.items) {
    assert.equal(list.filter((n) => n.itemId === i.id).length, 1);
    assert.deepEqual(inside(list, `i:${i.id}`), []);
    assert.equal(get(list, get(list, `i:${i.id}`).parent).parent, 'hub');
  }
});

test('without a work file the tracker groups are the branches', () => {
  assert.deepEqual(inside(grown([], { work: null }), 'hub'), ['quick', 'board', 'p:Garden']);
  assert.deepEqual(
    arrange({ nodes: [] }).map((n) => [n.title, n.status]),
    [
      ['Jarvis', 'off'],
      ['Quick unblocks', 'todo'],
    ],
  );
});

test('live work goes to its ticket or item, else its repository, else a matching vertical, else the hub', () => {
  const list = grown([
    agent('m', 'Lead for AB-7'),
    agent('h', 'plain helper', { parent: 'a:sess:m' }),
    agent('i', 'Do S1.1', { parent: 'a:sess:m' }),
    agent('d', 'Fix AB-7 hinge', { repo: 'door' }),
    agent('r', 'Tidy', { repo: 'lock-api' }),
    agent('w', 'Print a Key Card'),
    agent('c', 'Coordinator'),
    agent('e', 'A44 and S1.10'),
  ]);
  assert.deepEqual(
    ['m', 'h', 'i', 'd', 'r', 'w', 'c', 'e'].map((id) => get(list, `a:sess:${id}`).parent),
    ['t:AB-7', 'a:sess:m', 'i:S1.1', 'r:AB-7/org/door', 'r:AB-7/org/lock-api', 'v:Zoo/Gates', 'hub', 'hub'],
  );
  assert.deepEqual(
    ['p:Zoo', 't:AB-7', 'i:S1.1', 'p:Not sorted'].map((id) => get(list, id).status),
    ['working', 'working', 'working', 'todo'],
  );
  assert.ok(names('do a1 now', 'A1'));
  for (const other of ['A14', 'A1.2', 'xA1', 'AB-1']) assert.ok(!names(other, 'A1'), other);
});

test('finished work stays grouped under its ticket, and leaves with it', () => {
  const list = grown([
    agent('a', 'AB-7 one', past),
    agent('b', 'AB-7 two', past),
    agent('k', 'helper', { parent: 'a:sess:b', ...past }),
    agent('one', 'S1.1 alone', past),
    agent('x', 'AB-8 old ticket', past),
    agent('y', 'S1.2 ticked off', past),
    agent('z', 'A9 left the board', past),
    agent('live', 'AB-8 still going'),
  ]);
  const group = get(list, 'done:t:AB-7');
  assert.deepEqual([group.title, group.list.length], ['3 finished', 3]);
  assert.equal(get(list, 'a:sess:one').parent, 'i:S1.1');
  assert.equal(get(list, 'a:sess:live').parent, 'v:Zoo/Gates');
  assert.doesNotMatch(JSON.stringify(list), /AB-8 old ticket|ticked off|left the board/);
});

test('data files: only known fields pass, and a half-written file is refused', () => {
  const { items } = parseBoard(
    JSON.stringify({ at: 5, items: [{ ...task('T'), secret: 'SECRET', kind: null }, { id: 'no title' }] }),
  );
  assert.deepEqual([items.length, items[0].kind], [1, '']);
  const work = parseWork(
    JSON.stringify({
      products: [
        {
          name: 'P',
          secret: 'SECRET',
          verticals: [
            {
              name: 'V',
              secret: 'SECRET',
              tickets: [{ key: 'K-1', secret: 'SECRET', repos: [{ name: 'r', secret: 'SECRET' }] }],
            },
          ],
        },
      ],
    }),
  );
  assert.doesNotMatch(JSON.stringify([items, work]), /SECRET/);
  for (const raw of ['{"items":[{"id"', '{}', 'null'])
    assert.deepEqual([parseBoard(raw), parseWork(raw)], [null, null]);
});

const shot = (agents, extra) =>
  toSnapshot({
    nodes: grown(agents),
    sessions: [{ sessionId: 'sess', name: 'Jarvis', startedAt: 1 }],
    now: NOW,
    ...extra,
  });
const node = (s, id) => s.nodes.find((n) => n.id === id);

test('snapshot: kinds, states and links the page can trust', () => {
  const s = shot([
    agent('m', 'AB-7 lead', { step: { tool: 'Bash', text: 'Testing' } }),
    agent('q', 'AB-7 quiet', { status: 'silent' }),
    agent('a', 'S1.1 one', past),
    agent('b', 'S1.1 two', { ...past, status: 'failed' }),
  ]);
  assert.deepEqual(
    [node(s, 'quick').kind, node(s, 'quick').status, node(s, 'quick').meta.mins],
    ['unblocks', 'waiting', 11],
  );
  assert.deepEqual(
    [node(s, 't:AB-7').label, node(s, 't:AB-7').ticketKey, node(s, 't:AB-7').status],
    ['New lock', 'AB-7', 'live'],
  );
  assert.equal(node(s, 'r:AB-7/org/lock-api').url, undefined); // only https
  assert.deepEqual(node(s, 'r:AB-7/org/door').meta, { mrStatus: 'draft', mrUrl: 'https://x.example/3' });
  assert.deepEqual(
    [node(s, 'a:sess:m').status, node(s, 'a:sess:m').agentId, node(s, 'a:sess:m').meta.step],
    ['live', 'm', 'Testing'],
  );
  assert.match(node(s, 'a:sess:q').meta.note, /No activity/);
  const group = node(s, 'done:i:S1.1');
  assert.deepEqual(
    [group.kind, group.dimmed, group.finished.map((f) => [f.agentId, f.status])],
    [
      'group',
      true,
      [
        ['a', 'finished'],
        ['b', 'failed'],
      ],
    ],
  );
  assert.deepEqual(node(s, 't:AB-7').meta.related, ['i:A1', 'i:A2']);
  assert.deepEqual(s.hidden, [{ key: 'AB-8', title: 'Old', status: 'Done' }]);
  assert.equal(node(s, 'i:A1').meta.waiting, 'Someone');
});

test('snapshot: agents of another session cannot be messaged from here', () => {
  const other = { ...agent('x', 'Elsewhere'), id: 'a:other:x' };
  assert.equal(node(shot([other]), 'a:other:x').agentId, undefined);
});

/** Without the wording stamp, which test/deck.test.mjs covers. */
const unstamped = (entry) => ({
  ...entry,
  questions: entry.questions.map(({ rev, ...q }) => (assert.match(rev, /^[0-9a-f]{16}$/), q)),
});

test('snapshot: prepared questions, conversation and item states', () => {
  const s = shot([], {
    items: {
      A1: { question: 'Which?', options: ['x', 'y'], recommended: 'y', draft: 'Hello', secret: 'SECRET' },
      A2: { state: 'working' },
      'S1.1': { question: 'And?', options: [{ id: 'o', label: 'O', detail: 'd', recommended: true }] },
    },
    messages: [
      { id: '1', at: NOW, from: 'user', type: 'done', itemId: 'A3' },
      { id: '2', at: NOW, from: 'user', type: 'start', itemId: 'A4' },
      { id: '3', at: NOW, from: 'jarvis', text: 'ok', replyTo: '1', secret: 'SECRET' },
      { id: '4', at: NOW, from: 'user', type: 'start', ticketKey: 'AB-7' },
    ],
  });
  assert.deepEqual(unstamped(s.prepared[0]), {
    itemId: 'A1',
    questions: [
      {
        id: 'Which?',
        question: 'Which?',
        options: [
          { id: 'x', label: 'x' },
          { id: 'y', label: 'y', recommended: true },
        ],
      },
    ],
    draft: 'Hello',
    draftId: '185f8db32271fe25',
  });
  assert.equal(s.prepared[2].questions[0].options[0].recommended, true);
  assert.deepEqual(
    [node(s, 'i:A3').status, node(s, 'i:A2').status, node(s, 'i:A4').meta.note, node(s, 't:AB-7').meta.note],
    ['closing', 'live', 'Queued', 'Queued'],
  );
  assert.deepEqual(s.replies, [{ id: '3', at: new Date(NOW).toISOString(), text: 'ok', inReplyTo: '1' }]);
  assert.deepEqual(
    s.sent.map((m) => m.type),
    ['done', 'start', 'start'],
  );
  assert.doesNotMatch(JSON.stringify(s), /SECRET/);
});

test('snapshot: the board copy is stale after ten minutes, or once a check failed', () => {
  assert.deepEqual(
    [NOW - 9 * 60_000, NOW - 11 * 60_000, null].map((boardAt) => shot([], { boardAt }).boardStale),
    [false, true, false],
  );
  assert.equal(shot([], { boardAt: NOW, refresh: { running: false, error: 'x' } }).boardStale, true);
});

test('snapshot: tickets keep the time they were checked, apart from the board', () => {
  const at = Date.parse('2026-01-01T00:00:00Z');
  for (const given of [at, '2026-01-01T00:00:00Z'])
    assert.equal(parseWork(JSON.stringify({ at: given, products: [] })).at, at);
  const s = shot([], { boardAt: NOW, workAt: at });
  assert.deepEqual([s.ticketsAt, s.boardAt], ['2026-01-01T00:00:00.000Z', new Date(NOW).toISOString()]);
  assert.equal(shot([], { workAt: parseWork('{"products":[]}').at }).ticketsAt, undefined);
});

test('snapshot: several questions and one approval for a ticket, with its spend', () => {
  const s = shot([], {
    items: {
      'AB-7': {
        questions: [{ id: 'size', question: 'How big?', options: ['S'] }, { question: 'When,\nthen?' }, { id: 'none' }],
        action: 'Comment on\nAB-7',
        draft: 'Hi',
      },
    },
    messages: [
      { id: '1', at: NOW, from: 'user', type: 'decision', ticketKey: 'AB-7', questionId: 'size', optionId: 'S' },
      { id: '2', at: NOW, from: 'user', type: 'approve', ticketKey: 'AB-7', action: 'Comment on AB-7', text: 'Hi' },
    ],
    spend: { today: 60, agents: [{ titles: ['AB-7 build'], usd: 53.456, today: 50.004 }] },
    limits: { dayLimit: 50, ticketLimit: 25 },
  });
  assert.deepEqual(s.prepared.map(unstamped), [
    {
      itemId: 'AB-7',
      questions: [
        {
          id: 'size',
          question: 'How big?',
          options: [{ id: 'S', label: 'S' }],
          answer: { at: new Date(NOW).toISOString(), optionId: 'S' },
        },
        { id: 'When, then?', question: 'When,\nthen?' },
      ],
      action: 'Comment on AB-7',
      draft: 'Hi',
      draftId: '3639efcd08abb273',
      approved: [{ at: new Date(NOW).toISOString(), text: 'Hi', current: true }],
    },
  ]);
  assert.deepEqual([s.sent[0].questionId, s.sent[1].action], ['size', 'Comment on AB-7']);
  assert.equal(node(s, 't:AB-7').meta.spent, 53.46);
  assert.match(s.spend.blocked, /daily limit for ticket work is reached/);
});

test('importance fields reach the node: why falls back to ask, repeats share a key', () => {
  const alert = (id, ask, extra) => task(id, { kind: 'alert', ask, ...extra });
  const board = parseBoard(
    JSON.stringify({
      at: NOW,
      items: [
        alert('A1', 'Disk   is full', { rank: 1, ticket: 'AB-7', due: '2026-05-10' }),
        alert('A2', 'Disk is full', { rank: 2, why: 'x'.repeat(120) }),
        task('A5', { rank: 0, due: 'soon', ticket: 'not a key', next: 'call back' }),
      ],
    }),
  );
  const nodes = toSnapshot({ nodes: arrange({ nodes: [hub], board, work: WORK }), now: NOW }).nodes;
  const meta = (id) => nodes.find((n) => n.id === id).meta;
  const { rank, due, ticket, why, home, alike } = meta('i:A1');
  assert.deepEqual([rank, due, ticket, why, home], [1, '2026-05-10', 'AB-7', 'Disk is full', 'Zoo']);
  assert.equal(meta('i:A2').why.length, 90);
  assert.equal(meta('i:A2').alike, alike);
  assert.ok(alike);
  assert.deepEqual([meta('i:A5').rank, meta('i:A5').due, meta('i:A5').ticket], [undefined, undefined, undefined]);
  assert.equal(meta('i:A5').why, 'call back');
  assert.ok(meta('t:AB-7').related.includes('i:A1'));
});

test('an approval settles an item only for the draft it was given for', () => {
  const items = (draft) => ({ A1: { question: 'Now?', options: ['x'], action: 'Post it', draft, state: 'needs-you' } });
  const { draftId } = shot([], { items: items('One') }).prepared[0];
  const line = (more) => ({ at: NOW, from: 'user', type: 'approve', itemId: 'A1', action: 'Post it', ...more });
  const now = { at: NOW, from: 'user', type: 'decision', itemId: 'A1', optionId: 'x' };
  const done = (draft, answer) => readAnswers(items(draft), [now, answer]).done.has('A1');
  assert.ok(done('One', line({ text: 'One' })));
  assert.ok(done('One', line({ text: 'One, edited', draftId })));
  assert.ok(!done('Two', line({ text: 'One' })));
  assert.ok(!done('Two', line({ text: 'One, edited', draftId })));
  assert.equal(
    node(shot([], { items: items('Two'), answers: [now, line({ text: 'One' })] }), 'i:A1').status,
    'waiting',
  );
});

test('an item says when the ticket it is about is over its limit', () => {
  const board = { at: NOW, items: [task('A1'), task('A5', { ticket: 'AB-7' }), task('A6')] };
  const spend = { today: 30, agents: [{ titles: ['AB-7 build'], usd: 30, today: 1 }] };
  const s = toSnapshot({ nodes: arrange({ nodes: [hub], board, work: WORK }), spend, now: NOW });
  const reason = (id) => node(s, id).meta.ticketBlocked;
  assert.match(reason('i:A1'), /ticket limit is reached/); // listed by the ticket
  assert.match(reason('i:A5'), /ticket limit is reached/); // names the ticket itself
  assert.equal(reason('i:A6'), undefined);
});

test('a sent answer stands until the question changes, and the item stops waiting for the user', () => {
  const items = {
    A1: { question: 'Which?', options: ['x'], state: 'needs-you' },
    A2: { questions: [{ question: 'One?' }, { question: 'Two?' }], state: 'needs-you' },
    A3: { question: 'Send it?', options: ['x'], action: 'send it', state: 'needs-you' },
  };
  const line = (itemId, more) => ({ at: NOW, from: 'user', type: 'decision', itemId, ...more });
  const answers = [
    line('A1', { optionId: 'x' }),
    line('A2', { questionId: 'One?', text: 'yes' }),
    line('A3', { questionId: 'Send it?', optionId: 'x' }),
  ];
  const s = shot([], { items, answers });
  assert.equal(s.prepared[0].questions[0].answer.optionId, 'x');
  assert.equal(s.prepared[1].questions[1].answer, undefined);
  assert.deepEqual([...readAnswers(items, answers).done], ['A1']);
  assert.equal(node(s, 'i:A1').meta.note, 'Jarvis is on it');
  assert.notEqual(node(s, 'i:A1').status, 'waiting');
  assert.deepEqual([node(s, 'i:A2').status, node(s, 'i:A3').status], ['waiting', 'waiting']);
  const approved = [...answers, { at: NOW, from: 'user', type: 'approve', itemId: 'A3', action: 'send it' }];
  assert.ok(readAnswers(items, approved).done.has('A3'));
  const asked = { A1: { question: 'Which now?', options: ['x'] } };
  assert.equal(readAnswers(asked, [line('A1', { questionId: 'Which?', optionId: 'x' })]).done.size, 0);
});

test('a running agent shows how many steps it took in the last minute', () => {
  const steps = [90, 59, 5].map((s) => ({ at: NOW - s * 1000, tool: 'Read', text: '' }));
  const agent = (id, status) => ({ id, parent: 'hub', kind: 'agent', title: id, status, steps });
  const { nodes } = toSnapshot({
    nodes: [agent('busy', 'working'), agent('over', 'done'), agent('quiet', 'silent')],
    now: NOW,
  });
  assert.deepEqual(
    nodes.map((n) => n.meta?.pace),
    [2, undefined, undefined],
  );
});

test('a vertical named like its product adds no level: its tickets and items hang on the product', () => {
  const ticket = (key) => ({ key, title: 'Try it', status: 'In progress', inSprint: true, items: [], repos: [] });
  const work = parseWork(
    JSON.stringify({
      products: [
        { name: 'Kite', verticals: [{ name: 'Kite', match: ['kite'], items: ['K9'], tickets: [ticket('KIT-1')] }] },
        { name: 'Drum', verticals: [{ name: 'Sticks', match: [], items: [], tickets: [ticket('DRU-1')] }] },
      ],
    }),
  );
  const session = { id: 's1', parent: null, kind: 'session', title: 'fly the kite', status: 'working', startedAt: NOW };
  const groups = [{ title: 'Kite', items: [{ id: 'K9', text: 'wind the string' }] }];
  const tree = arrange({ nodes: [session], groups, work });
  const parent = (id) => tree.find((n) => n.id === id)?.parent;
  assert.equal(parent('p:Kite'), 'hub');
  for (const id of ['t:KIT-1', 'i:K9', 's1']) assert.equal(parent(id), 'p:Kite', id);
  assert.equal(parent('v:Kite/Kite'), undefined);
  assert.equal(parent('t:DRU-1'), 'v:Drum/Sticks');
});
