# Jarvis: talking and answering in the console

## Set up, once

Speech is turned into text on this computer, so it needs two things that Jarvis does not bring with it:

1. `brew install whisper-cpp` (macOS): the programs.
2. `npm run voice:model`: the speech model, one download of about 570 MB from whisper.cpp's own page on Hugging Face, checked against a fixed checksum, kept in the data folder under `models/`. It is the only thing here that downloads anything.

Until both are there, a click on Jarvis says which one is missing and what to run, and stops; typing in Conversation always works. The same goes for a microphone that is blocked, missing or not offered by the browser: the page says why and what to do. It needs a browser with a microphone for this page: Chrome, Edge or Safari on this computer. An app's built-in browser may refuse the microphone; open the page in Chrome then.

## Talking with Jarvis

Click the Jarvis orb and speak. After a pause of about a second what you said is sent by itself as a `message`, and
Jarvis's reply to it is read out; then it listens again. Click the orb again, or press Escape, to stop the mic and the
speech at once. After 2 minutes of silence it stops by itself (10 minutes if a reply is still awaited).

- **Speech is never an approval.** It is only ever sent as `message`, whatever was said.
- With an item or ticket panel open, the message carries its `itemId` or `ticketKey`.
- Only replies that answer this conversation are spoken (`reply --to <id>`). Others are shown.
- After 10 s without a reply it says "On it" once.
- The mic is ignored while Jarvis speaks, so it cannot hear itself. To interrupt, click the orb.
- Silence, noise and the phrases whisper invents for them ("thank you", "you") are not sent.
- Words and state show under the map and on the orb: listening, hearing you, thinking, speaking.

Replies are read by the browser, about 60 words each, only with voices that run on this computer (en-IN, then en-GB,
then any English); with none they are only shown. Code, tables, URLs, paths and hashes are left out, and a reply that
looks like it holds a secret or an email address is replaced by a notice. This is pattern matching, not a guarantee.

Code: `web/src/voice/listen.ts` (the open mic), `talk.ts` (the conversation), `voice.js` (speaking). Transcription is
the same as for dictation, below.

## The channel

Files in `~/.jarvis` (`data` in the settings moves it), folder 0700, files 0600, refused inside a git repository.

| File           | Written by | Holds                                          |
| :------------- | :--------- | :--------------------------------------------- |
| `inbox.jsonl`  | the page   | your messages, answers, approvals and starts   |
| `outbox.jsonl` | Jarvis     | replies                                        |
| `items.json`   | Jarvis     | each item's question, options, draft and state |

Inbox types: `message`, `decision` (an answer), `approve`, `start`, `done`. A line can carry `itemId` or `ticketKey`, `questionId`, `optionId`, `action`, `draftId`, `agentId` and `text`. A `decision` can instead carry `optionIds` (several, for a `multi` question) or `maybe: true` (not sure, tell me more: file the question again with different words), and `rev`, the wording it answered. An `approve` for a [`docupdate` question](README.md#text-for-a-page-elsewhere) also carries `questionId`, `rev`, `target` (the address of the page) and optionally `place`: publish exactly its `text` on that page, and nothing else.

`items.json` is keyed by item id or ticket key:

```json
{
  "DEMO-7": {
    "state": "needs-you",
    "questions": [
      {
        "id": "scope",
        "question": "Which reports?",
        "context": "Why it matters",
        "options": ["All", "Daily"],
        "recommended": "Daily"
      }
    ],
    "action": "Post this comment on DEMO-7",
    "draft": "The daily report is ready."
  }
}
```

- `question`, `context`, `options` and `recommended` may also sit on the entry itself when there is only one question.
- `kind` and `unblocks` are optional: see [Quick decisions](README.md#quick-decisions). A `maybe` line, like every `decision`, approves nothing.
- Give a new question a new `id`: the page shows an answered id as answered. Without one, its text is the id.
- `action` is exactly what an approval allows: one line, up to 300 characters, with `draft` when it uses a text. The approval carries the `action` and the text as the user left it.
- **Only an `approve` line approves anything.** A `decision` or `message` never does, whatever it says. A draft without an `action` cannot be approved.
- A draft can have up to 4000 characters, which is what an approval can carry. `ask` below refuses a longer one; if one is written by hand, the page says so and it cannot be approved until it is shortened.
- An approval is taken once: the server refuses another with the same item, `action` and text, also after a restart. To ask for the same thing again, word the `action` differently. A revised draft needs a new approval; `draftId` in the line says which draft an edited text was for.
- The server also refuses an approval whose `action` or draft is no longer the one asked, a `start` over the day's limit or its ticket's limit (an item counts for the ticket it is about), and a second `start` for the same thing within a minute.

```sh
echo "Done." | node channel.mjs reply [--item ID] [--to ID]
echo '{"action":"Post it","draft":"Hello"}' | node channel.mjs ask ID   # replaces that entry in items.json
```

The page can only append text to the inbox. Nothing there runs a command or calls another service; Jarvis reads it and acts.

## Speaking to it

Click the mic to start, click again to stop, Escape to throw the dictated words away. It stops by itself at 2 minutes.
The words go in at the cursor of the text box for you to check; nothing is sent automatically, and what you typed is
never replaced. Starting dictation ends a conversation.

The recording is transcribed on this computer by whisper.cpp. Nothing is sent elsewhere.

### Write as I speak

On by default, next to the mic, and remembered in the browser. Words appear about every second and may change until
you pause; after a pause of 0.6 s a phrase is settled and stays as it is. A phrase with no pause is cut at its quietest
moment after 20 s. On stop only the last phrase is transcribed again, so the wait does not grow with the recording.
Send is off for that box until you stop. If you edit the dictated words they become yours, and dictation goes on after
them. If live text fails the page says so, and the whole recording is written when you stop, as with the choice off.

It uses `whisper-server`, started when the mic starts and stopped 10 s after the last request, so the model's memory is
not held all the time. It listens on a Unix socket in a private (0700) temp folder, not on a port, so no web page can
reach it; only `POST /dictate` with the usual token and origin checks does. A shell wrapper stops it if the page's
server exits for any reason. Audio for it stays in memory.

| Piece    | Where                                                                                                                                                                               |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser  | `web/src/voice/mic.ts` (recording, pauses), `web/src/voice/insert.ts` (the text box), `web/public/mic-worklet.js`                                                                   |
| Server   | `dictate.mjs` (`POST /dictate`), `whisper-server.mjs`                                                                                                                               |
| Programs | `whisper-cli` and `whisper-server` (on macOS `brew install whisper-cpp`), found in `/opt/homebrew/bin` or `/usr/local/bin`, or `JARVIS_WHISPER_BIN` and `JARVIS_WHISPER_SERVER_BIN` |
| Model    | `~/.jarvis/models/ggml-large-v3-turbo-q5_0.bin`, or `JARVIS_WHISPER_MODEL`                                                                                                          |
| Language | English; `JARVIS_WHISPER_LANG` changes it                                                                                                                                           |

Measured on one laptop with synthetic speech: a word appears about 1.2 s after it is said (at most 2 to 3 s); the final
text comes about 1 s after stop for 5 s, 30 s and 2 minute recordings, against 2.8, 3.0 and 6.8 s with the choice off.
`whisper-server` holds about 750 MB while it runs. In a conversation a message goes 1.4 to 2 s after the last word.

With the choice off, audio exists only as a private (0600) temp file in the data folder while it is transcribed.
Neither audio nor text is logged. Product and ticket names from `work.json` are passed to whisper as hints.
