// Shared contract for the Jarvis console rebuild.
// Only the lead agent changes it; others ask the lead.
export type NodeKind =
  | 'hub'
  | 'unblocks'
  | 'product'
  | 'vertical'
  | 'ticket'
  | 'repo'
  | 'agent'
  | 'shell'
  | 'item'
  | 'group'
  | 'sessions'
  | 'session'
  | 'followups' // the branch of what the user waits on others for
  | 'followup';
export type Status = 'live' | 'waiting' | 'idle' | 'finished' | 'failed' | 'closing' | 'none';
export interface TreeNode {
  id: string; // unique in the tree, stable across updates
  kind: NodeKind;
  label: string;
  parentId: string | null; // null only for the hub
  status: Status;
  dimmed: boolean; // finished work whose ticket/item is still open
  itemId?: string; // tracker/board id, on one node only
  fromBoard?: true; // items: copied from the Action board, so opening one checks for changes
  agentId?: string; // set on agents that can be messaged
  ticketKey?: string;
  url?: string; // https only
  meta?: {
    ticketStatus?: string;
    spent?: number; // tickets: estimated USD so far
    blocked?: string; // tickets: why work cannot be started, when over the ticket limit
    ticketBlocked?: string; // items: the same, for the ticket they are about
    related?: string[]; // tickets: ids of the Action board items about it, which hang on their own branches
    mrStatus?: string;
    mrUrl?: string;
    prio?: string;
    rank?: number; // items: the board's own order, 1 is most important
    due?: string; // items: YYYY-MM-DD
    why?: string; // items: one line on why it matters
    ticket?: string; // items: the ticket they are about
    home?: string; // items: the product they belong to
    alike?: string; // alerts that say the same thing share this
    mins?: number;
    step?: string;
    model?: string;
    tokens?: number;
    pace?: number; // running sessions and agents: steps taken in the last minute, up to 12
    count?: number;
    ask?: string;
    waiting?: string;
    where?: string;
    next?: string; // items: what is asked, who is waiting, where it was asked, next step
    note?: string;
    project?: string;
    startedAt?: string;
    endedAt?: string;
    remind?: true; // follow-ups: waited long enough to send a reminder
    followup?: Followup;
  };
  finished?: FinishedWork[]; // kind 'group' only: the finished agents and shells it stands for, newest first
}
/** Something other people have to do for the user. */
export interface Followup {
  type: 'approval' | 'reply' | 'review' | 'other';
  waitingFor?: string;
  since?: string;
  age?: string; // "today", "4 days"
  checkedAt?: string;
  about?: string;
  nudge?: string; // a reminder the user can copy and send; the page sends nothing
}
export interface FinishedWork {
  id: string;
  label: string;
  kind: 'agent' | 'shell';
  status: 'finished' | 'failed';
  agentId?: string;
  model?: string;
  tokens?: number;
  startedAt?: string;
  endedAt?: string;
}
export interface Question {
  id?: string; // sent back as questionId
  question: string;
  context?: string;
  options?: { id: string; label: string; detail?: string; recommended?: boolean }[];
  kind?: 'yesno' | 'yesnomaybe' | 'multi'; // absent: one of the options, or words
  doc?: DocUpdate; // a text to publish on a page elsewhere; the options are what can be done with it
  unblocks?: true; // agent work waits for this answer
  rev?: string; // changes whenever the wording does; sent back with the answer
  answer?: { at: string; optionId?: string; optionIds?: string[]; text?: string }; // what the user already sent
  maybe?: { at: string; text?: string }; // the user asked for more; the question stays open
}
/** A text proposed for a page elsewhere. This page publishes nothing: it only records the approval. */
export interface DocUpdate {
  target: { title: string; url: string }; // http or https
  current?: string; // what the page says now
  proposed: string;
  note?: string;
  place?: string; // where on the page it goes
  action: string; // what publishing allows; sent back with the approval
}
/** What Jarvis needs from the user about one item or ticket. */
export interface PreparedItem {
  itemId: string; // or the ticket key
  questions?: Question[];
  action?: string; // what approving allows, exactly; nothing can be approved without it
  draft?: string; // the text that action would use
  draftId?: string; // sent back with the approval, to say which draft was on the page
  approved?: Approved[]; // every approval already given for this action, oldest first
}
export interface Approved {
  at: string;
  text?: string;
  current?: true; // given for the draft shown now, as it was or in the user's own words
}
export type Choice = 'option' | 'move' | 'drop';
export interface ClosingDecision {
  choice: Choice;
  optionId?: string;
  optionIds?: string[]; // several were picked
  note?: string;
  at: number;
  approved?: true; // a text approved for publishing; it can no longer be changed
  result?: string; // set once acted on; it can no longer be changed
}
/** One step in settling a session: an item, or one question of an item with several. */
export interface ClosingItem {
  itemId: string;
  title: string;
  questionId?: string;
  question?: string; // absent while Jarvis is still preparing it
  context?: string;
  options?: Question['options'];
  kind?: 'multi'; // several options may be picked
  action?: string; // acting on an option will need a separate approval
  decision?: ClosingDecision;
}
/** An old session to settle item by item and then close. */
export interface ClosingSession {
  id: string;
  title: string;
  closed: boolean; // closed from the page, or filed as closed: it has left the map
  state: 'open' | 'checking' | 'ready';
  review?: boolean; // every item is decided and the check has not been asked for yet
  check?: { ok: boolean; notes: string[] }; // only while ready
  summary?: string[]; // only while ready
  items: ClosingItem[];
}
/** Estimated USD at list prices, for sessions started in this setup's folders. */
export interface Spend {
  today: number; // ticket work, the only part the day limit is for
  notCounted: number; // everything else today
  dayLimit: number;
  ticketLimit: number;
  blocked?: string; // why no work can be started, when over the day limit
}
export interface Reply {
  id: string;
  at: string;
  text: string;
  itemId?: string;
  agentId?: string;
  inReplyTo?: string;
}
/** What the user already sent from the page, so the conversation survives a reload. */
export interface Sent extends InboxMessage {
  id: string;
  at: string;
}
/** A ticket that is finished, or neither in progress nor in the current sprint: listed, not on the map. */
export interface HiddenTicket {
  key: string;
  title: string;
  status: string;
  url?: string;
}
/** Something that only keeps things running: listed under Background, never on the map. */
export interface BackgroundWork {
  id: string;
  kind: 'session' | 'shell' | 'watcher';
  label: string;
  about?: string;
  status: 'running' | 'idle' | 'silent' | 'restarting' | 'stopped' | 'failed'; // the last two are problems
  startedAt?: string;
  lastActivity?: string;
  startedBy?: string;
}
export interface Snapshot {
  at: string;
  nodes: TreeNode[];
  hidden: HiddenTicket[];
  prepared: PreparedItem[];
  replies: Reply[];
  sent: Sent[];
  problems: string[]; // things that could not be read, so the view may be incomplete
  spend: Spend;
  background: BackgroundWork[];
  boardAt?: string;
  boardStale: boolean; // copied more than 10 minutes ago, or the last check failed
  ticketsAt?: string; // when ticket and pull request status was last checked
  refresh?: { running: boolean; error?: string }; // only when a refresh command is set
  closing?: ClosingSession[];
}
/** POST /inbox. useInbox().send(message) resolves with the stored record or rejects with a readable Error. */
export type InboxType = 'decision' | 'approve' | 'message' | 'start' | 'done' | 'move' | 'drop' | 'review' | 'close';
export interface InboxMessage {
  type: InboxType;
  text?: string;
  itemId?: string;
  optionId?: string;
  optionIds?: string[]; // decision only: every option picked, for a `multi` question
  maybe?: true; // decision only: not sure yet, tell me more. Never consent.
  other?: true; // decision only: `text` is the answer itself, not a note on an option
  rev?: string; // decision or approve: the wording that was on screen
  questionId?: string;
  action?: string; // approve only: the words the user saw
  draftId?: string; // approve only: the draft the user saw
  target?: string; // approve only: the address of the page to publish `text` on, for a question with `doc`
  place?: string; // with target: where on that page
  agentId?: string;
  ticketKey?: string;
  sessionId?: string; // review and close only
  anyway?: true; // close only: close although the check found something
}
export interface Position {
  x: number;
  y: number;
}
export type Layout = Map<string, Position & { width: number; height: number }>;
