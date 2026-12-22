// A spoken conversation with Jarvis: listen, send what was said as a message, speak the reply that
// answers it, listen again. Speech is only ever sent as `message`, so it can never approve anything.
import type { InboxMessage, Reply } from '../../../shared/types';
import type { ListenEvents, Listener } from './listen';
import { ECHO, overlap, UNSURE, wordsOf } from './echo';
import { speakable, type Voice, type VoiceUpdate } from './voice.js';

const ACK_MS = 10_000;
const IDLE_MS = 120_000;
const WAIT_MS = 600_000; // the longest it stays on for a reply that has not come
export const IDLE_STOP = 'Stopped after 2 minutes of silence. Click Jarvis to talk again.';
export const TYPE_INSTEAD = 'Open Conversation to type instead.';
export const INTERRUPTED = 'You spoke, so Jarvis stopped. The whole reply is in Conversation.';
export const HEARD_ITSELF =
  'That was probably Jarvis hearing itself, so nothing was sent. If it was you, say it again. Until you start a new conversation, click Jarvis to interrupt; headphones prevent this.';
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
  const said = wordsOf(text).join(' ');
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

  interface Run {
    voice: Voice;
    ears: Listener;
    speaking: boolean;
    hearing: boolean;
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
    /** The latest things said aloud, which is what the microphone may have picked up. */
    aloud: string[];
    /** What is being heard now started while Jarvis spoke. */
    over: boolean;
    /** Since the last interruption nobody has certainly got through, so the next one is not trusted. */
    doubt: boolean;
    /** It heard itself: the microphone stays closed while it speaks. */
    echoes: boolean;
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
    onState({ state, words: mine.words, reply: mine.reply, other: mine.other, notice: mine.notice });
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
        if (run !== mine || mine.hearing || mine.speaking) return;
        mine.acked = true;
        say(mine, 'On it.');
      }, ACK_MS);
  }

  function say(mine: Run, text: string) {
    mine.aloud = [...mine.aloud.slice(-2), speakable(text)];
    mine.voice.say(text);
  }

  function speak(mine: Run) {
    if (mine.hearing) return;
    for (const text of mine.queue.splice(0)) say(mine, text);
  }

  /** True when what interrupted Jarvis must not be sent, because it may be its own voice. */
  function itself(mine: Run, text: string): boolean {
    const share = overlap(text, mine.aloud.join(' '));
    if (mine.doubt || share >= ECHO) return true;
    mine.doubt = share >= UNSURE;
    return false;
  }

  function closeEars(mine: Run) {
    mine.echoes = true;
    if (mine.speaking) mine.ears.mute(true, false);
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

  async function heard(mine: Run, transcript: Promise<string>, over: boolean) {
    mine.busy++;
    report(mine);
    try {
      const text = await transcript;
      if (run !== mine) return;
      if (!worthSending(text)) {
        mine.words = '';
        if (over) mine.doubt = true;
        return;
      }
      if (over && itself(mine, text)) {
        mine.words = '';
        mine.notice = HEARD_ITSELF;
        closeEars(mine);
        return;
      }
      if (!over) mine.doubt = false; // said while Jarvis was silent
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
    keys?.removeEventListener('keydown', onKey);
    mine.ears.stop();
    mine.voice.stop();
    onState({ ...quiet, notice });
  }

  function start() {
    const mine: Run = (run = {
      voice: voice((update) => {
        if (run !== mine) return;
        mine.speaking = update.state === 'speaking';
        mine.ears.mute(mine.speaking, update.interruptible && !mine.echoes);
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
            mine.over = mine.speaking;
            rest(mine);
            if (mine.speaking) {
              mine.notice = INTERRUPTED;
              mine.voice.hush();
            }
          }
          report(mine);
          if (!on) queueMicrotask(() => run === mine && speak(mine)); // after the utterance is handed over
        },
        words(text) {
          mine.words = text;
          report(mine);
        },
        utterance: (text) => void heard(mine, text, mine.over),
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
      busy: 0,
      mine: new Set(),
      waiting: new Set(),
      spoken: new Set(),
      old: new Set(seen.map((reply) => reply.id)),
      queue: [],
      aloud: [],
      over: false,
      doubt: false,
      echoes: false,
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
