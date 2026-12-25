/**
 * Unsent text and send progress. It lives outside the components so both
 * survive live updates and switching panels; drafts also survive a reload.
 */
import { useSyncExternalStore } from 'react';
import type { InboxMessage } from '../../../shared/types';
import type { Send } from './types';

export type SendStatus = 'sending' | 'sent' | 'failed';

export interface Entry {
  id: string;
  /** Which control sent it, so that control can show progress. */
  key: string;
  at: string;
  message: InboxMessage;
  status: SendStatus;
  /** Id of the stored record, to match it with the same message in a snapshot. */
  storedId?: string;
  error?: string;
}

type Drafts = Readonly<Record<string, string>>;

const STORAGE_KEY = 'jarvis.drafts';

function load(): Drafts {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '{}');
    if (!saved || typeof saved !== 'object') return {};
    return Object.fromEntries(Object.entries(saved).filter(([, value]) => typeof value === 'string'));
  } catch {
    return {}; // storage blocked or damaged: start empty
  }
}

function save(drafts: Drafts): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(drafts));
  } catch {
    // Storage full or blocked: drafts still live in memory.
  }
}

let state: { drafts: Drafts; entries: readonly Entry[] } = { drafts: load(), entries: [] };
let activeKey: string | null = null;
let held: string | null = null; // the box that is getting live dictation
const carets = new Map<string, number>(); // where the cursor is in each open box
const moves = new Map<string, number>(); // where dictation wants it after writing
let nextId = 0;
const senders = new Map<string, { send: Send; draftKeys: string[] }>();
const listeners = new Set<() => void>();

function set(next: typeof state): void {
  if (next.drafts !== state.drafts) save(next.drafts);
  state = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const drafts = {
  get: (key: string): string => state.drafts[key] ?? '',
  set(key: string, value: string): void {
    set({ ...state, drafts: { ...state.drafts, [key]: value } });
  },
  /** Adds text at the end of a box. It never sends. */
  append(key: string, text: string): void {
    const current = drafts.get(key);
    const gap = current && !/\s$/.test(current) ? ' ' : '';
    drafts.set(key, current + gap + text);
  },
  /** The text box the user is on, or null when none is open. */
  activeKey: (): string | null => activeKey,
  setActive(key: string): void {
    activeKey = key;
  },
  release(key: string): void {
    if (activeKey === key) activeKey = null;
    carets.delete(key);
    moves.delete(key);
  },
  subscribe,
  caret: (key: string): number => carets.get(key) ?? drafts.get(key).length,
  setCaret(key: string, at: number): void {
    carets.set(key, at);
  },
  /** Sets text and cursor together, for dictation. */
  write(key: string, value: string, caret: number): void {
    carets.set(key, caret);
    moves.set(key, caret);
    drafts.set(key, value);
  },
  takeMove(key: string): number | undefined {
    const at = moves.get(key);
    moves.delete(key);
    return at;
  },
  /** While a box is held its words may still change, so it cannot be sent. */
  hold(key: string | null): void {
    held = key;
    set({ ...state });
  },
};

function update(id: string, patch: Partial<Entry>): void {
  set({ ...state, entries: state.entries.map((e) => (e.id === id ? { ...e, ...patch } : e)) });
}

function storedId(result: unknown): string | undefined {
  const id = (result as { id?: unknown } | null | undefined)?.id;
  return typeof id === 'string' ? id : undefined;
}

async function deliver(id: string): Promise<void> {
  const entry = state.entries.find((e) => e.id === id);
  const sender = senders.get(id);
  if (!entry || !sender) return;
  const sentDrafts = sender.draftKeys.map((key) => [key, drafts.get(key)] as const);
  update(id, { status: 'sending', error: undefined });
  let result: unknown;
  try {
    result = await sender.send(entry.message);
  } catch (error) {
    update(id, { status: 'failed', error: error instanceof Error ? error.message : String(error) });
    return;
  }
  update(id, { status: 'sent', storedId: storedId(result) });
  senders.delete(id);
  // Keep anything typed while the message was on its way.
  for (const [key, value] of sentDrafts) if (drafts.get(key) === value) drafts.set(key, '');
}

export interface Dispatch {
  key: string;
  message: InboxMessage;
  send: Send;
  /** Cleared once the send succeeds. */
  draftKeys?: string[];
}

/** Sends a message and records it. */
export function dispatch({ key, message, send, draftKeys = [] }: Dispatch): Promise<void> {
  // A second click can land before the control shows as busy.
  if (state.entries.some((e) => e.key === key && e.status === 'sending')) return Promise.resolve();
  nextId += 1;
  const id = `local-${nextId}`;
  senders.set(id, { send, draftKeys });
  const entry: Entry = { id, key, at: new Date().toISOString(), message, status: 'sending' };
  set({ ...state, entries: [...state.entries, entry] });
  return deliver(id);
}

/** The same, for a control that has to know whether it worked. */
export async function dispatchOrThrow({ send, ...rest }: Dispatch): Promise<void> {
  let failure: unknown;
  await dispatch({
    ...rest,
    send: (message) =>
      send(message).catch((error: unknown) => {
        failure = error;
        throw error;
      }),
  });
  if (failure !== undefined) throw failure;
}

export function retry(id: string): Promise<void> {
  const entry = state.entries.find((e) => e.id === id);
  return entry?.status === 'failed' ? deliver(id) : Promise.resolve();
}

export function resetStore(): void {
  activeKey = null;
  held = null;
  carets.clear();
  moves.clear();
  nextId = 0;
  senders.clear();
  set({ drafts: {}, entries: [] });
}

/** `initial` shows until the user types; after that their text wins. */
export function useDraft(key: string, initial = ''): [string, (value: string) => void] {
  const value = useSyncExternalStore(subscribe, () => state.drafts[key] ?? initial);
  return [value, (next) => drafts.set(key, next)];
}

export function useHeld(key: string): boolean {
  return useSyncExternalStore(subscribe, () => held === key);
}

export function useEntries(): readonly Entry[] {
  return useSyncExternalStore(subscribe, () => state.entries);
}

/** The latest message sent by one control. */
export function useLatest(key: string): Entry | undefined {
  return useEntries().findLast((e) => e.key === key);
}
