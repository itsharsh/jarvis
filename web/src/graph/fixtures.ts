// Synthetic work for tests and visual checks. Nothing here is real.
import type { NodeKind, Status, TreeNode } from '../../../shared/types';

const STATUSES: Status[] = ['none', 'live', 'waiting', 'idle', 'finished', 'failed', 'closing'];

export function node(id: string, kind: NodeKind, parentId: string | null, extra: Partial<TreeNode> = {}): TreeNode {
  return { id, kind, parentId, label: id, status: 'none', dimmed: false, ...extra };
}

/** Five uneven products, 54 tickets, 11 verticals, 69 tracker items and 34 quick unblocks. */
export function bigMap(): TreeNode[] {
  const nodes = [node('hub', 'hub', null, { label: 'Jarvis', status: 'live' })];
  const names = ['Atlas', 'Borealis', 'Cascade', 'Delta', 'Ember'];
  const shape = [
    [9, 2],
    [2, 1],
    [0, 1],
    [27, 1],
    [11, 0, 0],
  ];
  let ticket = 0;
  let item = 0;
  shape.forEach((verticals, p) => {
    const product = `p${p}`;
    nodes.push(node(product, 'product', 'hub', { label: names[p] as string }));
    verticals.forEach((count, v) => {
      const vertical = `${product}-v${v}`;
      nodes.push(node(vertical, 'vertical', product, { label: `Workstream ${p + 1}.${v + 1}` }));
      for (let t = 0; t < count; t += 1) {
        ticket += 1;
        const id = `t${ticket}`;
        const status = STATUSES[ticket % STATUSES.length] as Status;
        nodes.push(
          node(id, 'ticket', vertical, {
            ticketKey: `DEMO-${100 + ticket}`,
            label: `Tidy the sample pipeline, part ${ticket}`,
            status,
            dimmed: status === 'finished',
            meta: { ticketStatus: ticket % 2 ? 'In Development' : 'Backlog' },
          }),
        );
        if (ticket % 3 === 0) {
          nodes.push(
            node(`${id}-r`, 'repo', id, {
              label: `sample-service-${ticket}`,
              meta: { mrStatus: ticket % 2 ? 'open' : 'merged' },
            }),
          );
          if (ticket % 9 === 0) {
            nodes.push(
              node(`${id}-a`, 'agent', `${id}-r`, {
                label: 'Write the missing tests',
                status: 'live',
                meta: { step: 'Running tests', model: 'sample-model' },
              }),
            );
            nodes.push(node(`${id}-s`, 'shell', `${id}-a`, { label: 'watch tests', status: 'idle' }));
          }
        }
        for (let i = 0; item < 69 - 25 && i < (ticket % 5 === 1 ? 4 : 0); i += 1) {
          item += 1;
          nodes.push(
            node(`i${item}`, 'item', id, {
              itemId: `W${item}`,
              label: `Check the sample result ${item}`,
              status: i === 0 ? 'waiting' : 'none',
            }),
          );
        }
      }
      for (let i = 0; item < 69 && i < (v === 0 ? 5 : 0); i += 1) {
        item += 1;
        nodes.push(
          node(`i${item}`, 'item', vertical, { itemId: `W${item}`, label: `Reply about the demo plan ${item}` }),
        );
      }
    });
  });
  while (item < 69) {
    item += 1;
    nodes.push(
      node(`i${item}`, 'item', 'p4-v2', { itemId: `W${item}`, label: `Follow up on the sample note ${item}` }),
    );
  }
  nodes.push(node('unblocks', 'unblocks', 'hub', { label: 'Quick unblocks', meta: { count: 34 } }));
  for (let u = 1; u <= 34; u += 1) {
    nodes.push(
      node(`u${u}`, 'item', 'unblocks', {
        itemId: `W${u}`,
        label: `Answer a quick question ${u}`,
        meta: { mins: 5, prio: 'high' },
      }),
    );
  }
  return nodes;
}

/** About what a day really looks like: only current work, the board and the quick list two deep. */
export function dayMap(): TreeNode[] {
  const nodes = [node('hub', 'hub', null, { label: 'Jarvis', status: 'live' })];
  const add = (...args: Parameters<typeof node>) => nodes.push(node(...args));
  const names = ['Atlas platform', 'Borealis', 'Internal tooling', 'Delta', 'Ember labs'];
  names.forEach((label, p) => {
    add(`p${p}`, 'product', 'hub', { label, meta: { note: '6 open · 1 needs you' } });
    for (let v = 0; v < (p < 3 ? 2 : 1); v += 1) {
      const vertical = `p${p}-v${v}`;
      add(vertical, 'vertical', `p${p}`, { label: `Workstream ${p + 1}.${v + 1}` });
      for (let t = 0; t < 2; t += 1) {
        const id = `${vertical}-t${t}`;
        add(id, 'ticket', vertical, {
          ticketKey: `DEMO-${100 + nodes.length}`,
          label: t ? 'Tidy the sample pipeline and its nightly checks' : 'Sample export',
          status: p === 0 && !v ? 'live' : 'idle',
          meta: { ticketStatus: 'In Development' },
        });
        if (t === 0) add(`${id}-r`, 'repo', id, { label: `sample-service-${p}`, meta: { mrStatus: 'open' } });
        if (p === 0 && !v && !t) add(`${id}-a`, 'agent', `${id}-r`, { label: 'Write the tests', status: 'live' });
        if (p === 1 && t) add(`${id}-i`, 'item', id, { itemId: 'S1.2', label: 'Check the sample result' });
      }
    }
  });
  add('loose', 'agent', 'hub', { label: 'Draw the sample map', status: 'live' });
  add('board', 'product', 'hub', { label: 'Action board', meta: { count: 16 } });
  for (let i = 1; i <= 16; i += 1) {
    add(`b${i}`, 'item', 'board', { itemId: `W${i}`, label: `Reply about the demo plan ${i}`, status: 'waiting' });
  }
  add('quick', 'unblocks', 'hub', { label: 'Quick unblocks', status: 'waiting', meta: { count: 4 } });
  for (let u = 1; u <= 4; u += 1) {
    add(`q${u}`, 'item', 'quick', { itemId: `Q${u}`, label: `Answer a quick question ${u}`, meta: { mins: 5 } });
  }
  return nodes;
}

/** Nine branches, the most important work in the first ones, and many points in each of the others. */
export function nineBranches(): TreeNode[] {
  const nodes = [node('hub', 'hub', null, { label: 'Jarvis' })];
  for (let b = 0; b < 9; b += 1) {
    nodes.push(node(`n${b}`, 'product', 'hub', { label: `Orchard ${b}` }));
    for (let i = 0; i < 16; i += 1) {
      const meta = b < 3 && i === 0 ? { rank: b + 1, why: 'It expires' } : {};
      nodes.push(node(`n${b}-${i}`, 'item', `n${b}`, { label: `Sort the sample crates ${b}.${i}`, meta }));
    }
  }
  return nodes;
}
