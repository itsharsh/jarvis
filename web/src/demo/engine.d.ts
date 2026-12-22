import type { InboxMessage, Sent, Snapshot } from '../../../shared/types';

export function createDemoConsole(options?: { now?: () => number }): {
  snapshot(): Promise<Snapshot>;
  send(entry: InboxMessage): Promise<Sent>;
};
