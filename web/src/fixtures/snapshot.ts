import type { PreparedItem, Snapshot, Status, TreeNode } from '../../../shared/types';

// Made-up data in the real shape and size: 5 products, 10 verticals, 50 tickets, about 200 nodes.
const AT = '2030-01-01T10:00:00.000Z';
const PRODUCTS: Record<string, string[]> = {
  Orchard: ['Gates', 'Watering', 'Harvest', 'Beehives'],
  Bakery: ['Ovens', 'Counter'],
  Library: ['Lending', 'Catalogue'],
  Harbour: ['Moorings'],
  Workshop: ['Tools'],
};
const REPOS = ['lock-api', 'water-pump', 'web-stand', 'crate-tracker', 'bell-tower'];
const TITLES = [
  'Replace the old lock',
  'Move the timer to the new pump and check the pressure',
  'Label crates',
  'Fix the bell',
  'Tidy the shelves by season',
];
const STATUSES = ['In Progress', 'To Do', 'In Review', 'Blocked'];

function buildNodes(): TreeNode[] {
  const nodes: TreeNode[] = [];
  const add = (node: Partial<TreeNode> & Pick<TreeNode, 'id' | 'kind' | 'label' | 'parentId'>) =>
    nodes.push({ status: 'none', dimmed: false, ...node });
  const item = (n: number, parentId: string, status: Status = 'idle', prefix = 'i') =>
    add({
      id: `${prefix}:A${n}`,
      kind: 'item',
      label: `Answer question ${n} about the ${TITLES[n % 5]?.toLowerCase()}`,
      parentId,
      status,
      itemId: `A${n}`,
      meta: {
        prio: `p${(n % 3) + 1}`,
        mins: (n % 6) * 5 + 2,
        ask: `Which option should we take for question ${n}?`,
        waiting: 'Sam Example',
        where: 'team chat',
        next: 'Reply in the thread',
      },
    });

  add({
    id: 'hub',
    kind: 'hub',
    label: 'Jarvis',
    parentId: null,
    status: 'live',
    meta: { step: 'Checking the crates', model: 'example-model', tokens: 412_000 },
  });
  add({
    id: 'unblocks',
    kind: 'unblocks',
    label: 'Quick unblocks',
    parentId: 'hub',
    status: 'waiting',
    meta: { count: 4, mins: 23 },
  });
  for (const n of [1, 2, 3, 4]) item(n, 'unblocks', 'waiting', 'q');

  let ticket = 0;
  let question = 0;
  for (const [product, verticals] of Object.entries(PRODUCTS)) {
    add({
      id: `p:${product}`,
      kind: 'product',
      label: product,
      parentId: 'hub',
      status: product === 'Orchard' ? 'live' : 'idle',
    });
    for (const vertical of verticals) {
      const verticalId = `v:${product}/${vertical}`;
      add({ id: verticalId, kind: 'vertical', label: vertical, parentId: `p:${product}`, status: 'idle' });
      for (let i = 0; i < 5; i++) {
        const key = `EX-${100 + ++ticket}`;
        const ticketId = `t:${key}`;
        add({
          id: ticketId,
          kind: 'ticket',
          label: TITLES[i] ?? key,
          parentId: verticalId,
          status: ticket % 9 === 1 ? 'live' : 'idle',
          itemId: key,
          ticketKey: key,
          url: `https://tickets.example/${key}`,
          meta: { ticketStatus: STATUSES[ticket % 4] },
        });
        if (ticket % 7) item(++question, ticketId, question <= 6 ? 'waiting' : 'idle');
        if (ticket % 5 === 0) item(++question, verticalId, question === 9 ? 'closing' : 'idle');
        if (ticket % 3 || ticket % 9 === 1) {
          const repo = REPOS[ticket % 5] ?? 'lock-api';
          const repoId = `r:${key}/${repo}`;
          add({
            id: repoId,
            kind: 'repo',
            label: repo,
            parentId: ticketId,
            status: ticket % 9 === 1 ? 'live' : 'none',
            url: `https://code.example/${repo}`,
            meta: ticket % 4 ? { mrStatus: 'draft', mrUrl: `https://code.example/${repo}/changes/${ticket}` } : {},
          });
          if (ticket % 9 === 1) {
            const agentId = `lead${ticket}`;
            add({
              id: `a:${agentId}`,
              kind: 'agent',
              label: `Lead for ${key}`,
              parentId: repoId,
              status: 'live',
              agentId,
              meta: { step: 'Running the tests', model: 'example-model', tokens: 84_000, startedAt: AT },
            });
            add({
              id: `a:help${ticket}`,
              kind: 'agent',
              label: 'Test writer',
              parentId: `a:${agentId}`,
              status: ticket === 10 ? 'waiting' : 'live',
              agentId: `help${ticket}`,
              meta: { step: 'Reading the timer code', startedAt: AT },
            });
            add({
              id: `b:${ticket}`,
              kind: 'shell',
              label: 'Watch the build',
              parentId: `a:${agentId}`,
              status: 'live',
              meta: { startedAt: AT },
            });
          }
        }
        if (ticket % 8 === 0) {
          add({
            id: `done:${ticketId}`,
            kind: 'group',
            label: '3 finished',
            parentId: ticketId,
            status: 'finished',
            dimmed: true,
            meta: { count: 3 },
            finished: [1, 2, 3].map((n) => ({
              id: `f:${key}:${n}`,
              label: `Finished job ${n}`,
              kind: 'agent',
              status: n === 3 ? 'failed' : 'finished',
              startedAt: AT,
              endedAt: AT,
              tokens: 9000 * n,
            })),
          });
        }
        if (ticket % 13 === 0)
          add({
            id: `a:old${ticket}`,
            kind: 'agent',
            label: 'Checked the hinges',
            parentId: ticketId,
            status: ticket === 26 ? 'failed' : 'finished',
            dimmed: true,
            agentId: `old${ticket}`,
            meta: { endedAt: AT },
          });
      }
    }
  }
  add({ id: 'p:Empty shed', kind: 'product', label: 'Empty shed', parentId: 'hub' });
  add({ id: 'v:Empty shed/Attic', kind: 'vertical', label: 'Attic', parentId: 'p:Empty shed' });
  add({
    id: 'a:loose',
    kind: 'agent',
    label: 'General helper',
    parentId: 'hub',
    status: 'live',
    agentId: 'loose',
    meta: { step: 'Looking around', startedAt: AT },
  });
  return nodes;
}

const prepared: PreparedItem[] = [
  {
    itemId: 'A1',
    questions: [
      {
        question: 'Which lock should the north gate get?',
        context: 'The old one sticks in winter.',
        options: [
          { id: 'brass', label: 'Brass lock', detail: 'Two days, no new keys', recommended: true },
          { id: 'steel', label: 'Steel lock', detail: 'One day, everyone needs a new key' },
        ],
      },
    ],
    action: 'Send this to the gardeners',
    draft: 'We will fit the brass lock on Friday.',
  },
  { itemId: 'A2', questions: [{ question: 'Is it fine to stop the pump for an hour?' }] },
];

export const fixture: Snapshot = {
  at: AT,
  nodes: buildNodes(),
  hidden: [],
  prepared,
  replies: [
    { id: 'r1', at: AT, text: 'The gate work has started.', inReplyTo: 's1' },
    { id: 'r2', at: AT, text: 'I need a choice of lock before I go on.', itemId: 'A1' },
  ],
  sent: [
    { id: 's1', at: AT, type: 'message', text: 'How is the gate going?' },
    { id: 's2', at: AT, type: 'done', itemId: 'A9' },
  ],
  problems: [],
  background: [
    {
      id: 'place:0',
      kind: 'session',
      label: 'Gate checker',
      about: 'Checks every gate once a minute',
      status: 'idle',
      startedAt: '2020-01-01T09:00:00Z',
      lastActivity: '2020-01-01T10:00:00Z',
    },
  ],
  spend: { today: 12.4, notCounted: 3.1, dayLimit: 50, ticketLimit: 25 },
  boardAt: AT,
  boardStale: false,
};
