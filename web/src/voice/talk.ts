// A spoken conversation with Jarvis: listen, send what was said as a message, speak the reply that
// answers it, listen again. Speech is only ever sent as `message`, so it can never approve anything.
import type { InboxMessage, Reply } from '../../../shared/types';
import type { ListenEvents, Listener } from './listen';
import { ANSWER_SECONDS, mayInterrupt, microphone, TAIL_SECONDS, verdict } from './turns';
import type { Voice, VoiceUpdate } from './voice.js';

const ACK_MS = 10_000;
const IDLE_MS = 120_000;
const WAIT_MS = 600_000; // the longest it stays on for a reply that has not come
export const IDLE_STOP = 'Stopped after 2 minutes of silence. Click Jarvis to talk again.';
export const TYPE_INSTEAD = 'Open Conversation to type instead.';
export const INTERRUPTED = 'You spoke, so Jarvis stopped. The whole reply is in Conversation.';
export const STOPPED =
  'Stopped. Go on, I am listening. What you said over Jarvis was not heard, so say it now. The whole reply is in Conversation.';
export const PAUSE_FIRST = 'I did not hear the start of that. Pause, then say all of it.';
export const SAY_IT_NOW = 'Now say it, I am listening.';
export const HEARD_ITSELF =
  'Jarvis was stopped twice and nothing was said after it, so it probably hears itself. Until you start a new conversation, click Jarvis to interrupt; headphones prevent this.';
export const NO_VOICE = 'No on-device voice here, so replies are only shown.';

/** What whisper makes up from noise. Compared without punctuation or capitals. */
const INVENTED = new Set([
  'you',
  'thank you',
  'thank you very much',
  'thanks',
  'thanks for watching',
  'thank you for watching',
  'please subscribe',
  'bye',
  'so',
  'the',
  'um',
  'uh',
  'hmm',
]);

/** False for silence, noise and whisper's invented phrases. */
export function worthSending(text: string): boolean {
  const said = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return said !== '' && !INVENTED.has(said) && !said.startsWith('subtitles by');
}

export type TalkState = 'off' | 'listening' | 'hearing' | 'thinking' | 'speaking';

export interface TalkUpdate {
  state: TalkState;
  /** What is being said, or was last sent. */
  words: string;
  /** The last reply to something said here. */
  reply: string;
  /** A newer reply to something else: shown, not spoken. */
  other: string;
  notice: string;
  /** Jarvis is speaking, and speaking to it stops it. */
  stoppable?: boolean;
}

export interface TalkOptions {
  voice: (onState: (update: VoiceUpdate) => void) => Voice;
  listener: (events: ListenEvents) => Listener;
  /** Resolves with the stored message's id. */
  send: (message: InboxMessage) => Promise<{ id: string }>;
  /** What "this" means: the item or ticket that is open. */
  about?: () => Pick<InboxMessage, 'itemId' | 'ticketKey'>;
  onState: (update: TalkUpdate) => void;
  /** Escape ends the conversation. */
  keys?: Pick<Document, 'addEventListener' | 'removeEventListener'>;
}

export interface Talk {
  /** Call from a click: it starts a conversation, or ends the one that is on. */
  toggle(): void;
  stop(notice?: string): void;
  /** Every reply in the latest snapshot. Only answers to this conversation are spoken. */
  replies(all: readonly Reply[]): void;
  /** The person picked another voice. */
  chooseVoice(): void;
}

export function createTalk({ voice, listener, send, about, onState, keys = globalThis.document }: TalkOptions): Talk {
  let run: Run | null = null;
  let seen: readonly Reply[] = [];
  const quiet: TalkUpdate = { state: 'off', words: '', reply: '', other: '', notice: '' };

  interface Cut {
    /** Something said since then was sent. */
    sent: boolean;
    due: boolean;
    /** Jarvis was stopped. Not so when someone spoke too soon after it had ended by itself. */
    stopped: boolean;
    timer?: ReturnType<typeof setTimeout>;
  }

  interface Run {
    voice: Voice;
    ears: Listener;
    speaking: boolean;
    hearing: boolean;
    /** Someone is speaking who must pause before they are heard. */
    unheard: boolean;
    /** Utterances being transcribed or sent. */
    busy: number;
    /** Ids sent here, and those still without a reply. */
    mine: Set<string>;
    waiting: Set<string>;
    spoken: Set<string>;
    /** Replies that were already there when it started. */
    old: Set<string>;
    /** To say when the person has finished. */
    queue: string[];
    /** What the voice last said about itself. */
    sound: VoiceUpdate;
    /** Jarvis was interrupted, and it is not known yet whether by a person. */
    cut: Cut | null;
    falseStops: number;
    acked: boolean;
    words: string;
    reply: string;
    other: string;
    notice: string;
    ack?: ReturnType<typeof setTimeout>;
    idle?: ReturnType<typeof setTimeout>;
  }

  function report(mine: Run) {
    if (run !== mine) return;
    const state = mine.hearing
      ? 'hearing'
      : mine.speaking
        ? 'speaking'
        : mine.busy || mine.waiting.size
          ? 'thinking'
          : 'listening';
    const stoppable = state === 'speaking' && mine.sound.interruptible === true && mayInterrupt(mine.falseStops);
    onState({ state, words: mine.words, reply: mine.reply, other: mine.other, notice: mine.notice, stoppable });
  }

  /** Stops by itself when nothing has been said for a while, later if a reply is still awaited. */
  function rest(mine: Run, waited = 0) {
    clearTimeout(mine.idle);
    mine.idle = setTimeout(() => {
      if (mine.waiting.size && waited + IDLE_MS < WAIT_MS) rest(mine, waited + IDLE_MS);
      else stop(IDLE_STOP);
    }, IDLE_MS);
  }

  function awaitReply(mine: Run) {
    clearTimeout(mine.ack);
    if (!mine.waiting.size) mine.acked = false;
    else if (!mine.acked)
      mine.ack = setTimeout(() => {
        if (run !== mine || mine.hearing || mine.speaking || mine.cut) return;
        mine.acked = true;
        mine.voice.say('On it.');
      }, ACK_MS);
  }

  function speak(mine: Run) {
    if (mine.hearing || mine.cut) return; // the person has the floor
    for (const text of mine.queue.splice(0)) mine.voice.say(text);
  }

  /** The microphone follows the sound of the voice. */
  function floor(mine: Run) {
    mine.ears.mute(...microphone(mine.sound, mayInterrupt(mine.falseStops)));
    // The time to say something starts when it is quiet.
    if (mine.cut && !mine.cut.timer && !mine.sound.audible) allow(mine, mine.cut, TAIL_SECONDS + ANSWER_SECONDS);
  }

  /** Gives the person this long, from now, to begin. */
  function allow(mine: Run, cut: Cut, seconds: number) {
    clearTimeout(cut.timer);
    cut.due = false;
    cut.timer = setTimeout(() => {
      cut.due = true;
      settle(mine);
    }, seconds * 1000);
  }

  /** Someone, or something, spoke before Jarvis had finished. */
  function interrupt(mine: Run, notice: string) {
    if (mine.cut) return;
    mine.cut = { sent: false, due: false, stopped: true };
    mine.notice = notice;
    rest(mine);
    mine.voice.hush();
    floor(mine);
  }

  /** Once it is known who interrupted, Jarvis may speak again. */
  function settle(mine: Run) {
    if (run !== mine || !mine.cut) return;
    const was = verdict({ ...mine.cut, active: mine.hearing || mine.unheard || mine.busy > 0 });
    if (was === 'open') return;
    const { stopped, timer } = mine.cut;
    clearTimeout(timer);
    mine.cut = null;
    if (stopped && was === 'false stop') {
      mine.falseStops++;
      if (!mayInterrupt(mine.falseStops)) mine.notice = HEARD_ITSELF;
      floor(mine);
    }
    speak(mine);
    report(mine);
  }

  function answers(mine: Run) {
    for (const reply of seen) {
      if (mine.spoken.has(reply.id)) continue;
      if (!reply.inReplyTo || !mine.mine.has(reply.inReplyTo)) {
        if (!mine.old.has(reply.id)) mine.other = reply.text;
        continue;
      }
      mine.spoken.add(reply.id);
      if (mine.other === reply.text) mine.other = ''; // it arrived before its message was known
      mine.waiting.delete(reply.inReplyTo);
      mine.reply = reply.text;
      mine.queue.push(reply.text);
      awaitReply(mine);
      rest(mine);
    }
    speak(mine);
    report(mine);
  }

  async function heard(mine: Run, transcript: Promise<string>) {
    const { cut } = mine; // what was said before an interruption does not answer it
    mine.busy++;
    report(mine);
    try {
      const text = await transcript;
      if (run !== mine) return;
      if (!worthSending(text)) {
        mine.words = '';
        return;
      }
      if (cut) cut.sent = true;
      mine.words = text;
      mine.notice = '';
      rest(mine);
      report(mine);
      const { id } = await send({ type: 'message', text, ...about?.() });
      if (run !== mine) return;
      mine.mine.add(id);
      mine.waiting.add(id);
      awaitReply(mine);
    } catch (e) {
      mine.notice = `Not sent: ${(e as Error).message}`;
    } finally {
      mine.busy--;
      settle(mine);
      answers(mine);
    }
  }

  const onKey = (event: Event) => {
    if ((event as KeyboardEvent).key !== 'Escape') return;
    event.preventDefault();
    stop();
  };

  function stop(notice = '') {
    const mine = run;
    if (!mine) return;
    run = null;
    clearTimeout(mine.ack);
    clearTimeout(mine.idle);
    clearTimeout(mine.cut?.timer);
    keys?.removeEventListener('keydown', onKey);
    mine.ears.stop();
    mine.voice.stop();
    onState({ ...quiet, notice });
  }

  function start() {
    const mine: Run = (run = {
      voice: voice((update) => {
        if (run !== mine) return;
        mine.sound = update;
        mine.speaking = update.state === 'speaking';
        floor(mine);
        if (update.notice) mine.notice = update.notice;
        if (update.state === 'unavailable') mine.notice = NO_VOICE;
        report(mine);
      }),
      ears: listener({
        hearing(on) {
          if (run !== mine) return;
          mine.hearing = on;
          if (on) {
            mine.words = '';
            rest(mine);
            if (mine.speaking) interrupt(mine, INTERRUPTED); // in a gap between two sounds, so this is kept
          }
          report(mine);
          if (!on)
            queueMicrotask(() => {
              if (run !== mine) return;
              settle(mine);
              speak(mine);
            }); // after the utterance is handed over
        },
        interrupted() {
          if (run !== mine) return;
          interrupt(mine, STOPPED);
          report(mine);
        },
        waiting(on) {
          if (run !== mine) return;
          mine.unheard = on;
          if (on) {
            rest(mine);
            if (mine.speaking) interrupt(mine, PAUSE_FIRST);
            mine.cut ??= { sent: false, due: false, stopped: false }; // the next reply waits for them too
          } else if (mine.cut) allow(mine, mine.cut, ANSWER_SECONDS);
          mine.notice = on ? PAUSE_FIRST : SAY_IT_NOW;
          report(mine);
        },
        words(text) {
          mine.words = text;
          report(mine);
        },
        utterance: (text) => void heard(mine, text),
        unusable(reason) {
          if (run === mine) stop(`${reason} ${TYPE_INSTEAD}`);
        },
        notice(text) {
          if (run !== mine) return;
          mine.notice = text;
          report(mine);
        },
      }),
      speaking: false,
      hearing: false,
      unheard: false,
      busy: 0,
      mine: new Set(),
      waiting: new Set(),
      spoken: new Set(),
      old: new Set(seen.map((reply) => reply.id)),
      queue: [],
      sound: { state: 'idle' },
      cut: null,
      falseStops: 0,
      acked: false,
      words: '',
      reply: '',
      other: '',
      notice: '',
    });
    mine.voice.start(); // inside the click, as browser speech requires; no brief
    mine.ears.start().catch((e: Error) => {
      if (run === mine) stop(`${e.message} ${TYPE_INSTEAD}`);
    });
    keys?.addEventListener('keydown', onKey);
    rest(mine);
    report(mine);
  }

  return {
    toggle: () => (run ? stop() : start()),
    stop,
    replies(all) {
      seen = all;
      if (run) answers(run);
    },
    chooseVoice: () => run?.voice.choose(),
  };
}
