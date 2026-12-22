import { afterEach, vi } from 'vitest';
import type { Snapshot, TreeNode } from '../../../shared/types';
import { resetStore } from './store';
import type { Send } from './types';

afterEach(() => resetStore());

export function node(patch: Partial<TreeNode> = {}): TreeNode {
  return {
    id: 'n1',
    kind: 'item',
    label: 'Sample item',
    parentId: 'hub',
    status: 'waiting',
    dimmed: false,
    itemId: 'IT-1',
    ...patch,
  };
}

export function snapshot(patch: Partial<Snapshot> = {}): Snapshot {
  const at = '2020-01-01T10:00:00Z';
  const spend = { today: 0, notCounted: 0, dayLimit: 50, ticketLimit: 25 };
  return {
    at,
    nodes: [],
    hidden: [],
    prepared: [],
    replies: [],
    sent: [],
    problems: [],
    spend,
    background: [],
    boardStale: false,
    ...patch,
  };
}

export const okSend = () => vi.fn<Send>(() => Promise.resolve({ id: 'stored-1' }));

export const failOnceSend = () => okSend().mockRejectedValueOnce(new Error('offline'));

/** A send that finishes only when the test says so. */
export function heldSend() {
  let finish = () => {};
  const send = vi.fn<Send>(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  return { send, finish: () => finish() };
}
