import type { InboxMessage } from '../../../shared/types';

/** Resolves once Jarvis has the message (normally with the stored record); rejects with a readable Error. */
export type Send = (message: InboxMessage) => Promise<unknown>;
