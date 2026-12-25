# Jarvis: talking and answering in the console

## Set up, once

Speech is turned into text on this computer, so it needs two things that Jarvis does not bring with it:

1. `brew install whisper-cpp` (macOS): the programs.
2. `npm run voice:model`: the speech model, one download of about 570 MB from whisper.cpp's own page on Hugging Face, checked against a fixed checksum, kept in the data folder under `models/`.

For a natural voice that you can stop by speaking, there is one optional step: `npm run voice:natural`. It fetches the Kokoro model and one voice, about 93 MB, from a fixed version on Hugging Face into `models/kokoro/`, each file checked the same way. Without it the browser's own voice is used. Run again, it replaces a file whose content is wrong. After `npm install` these two commands are the only things that download anything, and the page itself asks only this server. During the install, `onnxruntime-node` (which `@huggingface/transformers` brings and nothing here uses) has a script that fetches GPU files on 64-bit Linux; `ignore-scripts=true` in `.npmrc` keeps npm from running it. Another package manager may not read that setting the same way.

Until both are there, a click on Jarvis says which one is missing and what to run, and stops; typing in Conversation always works. The same goes for a microphone that is blocked, missing or not offered by the browser: the page says why and what to do. It needs a browser with a microphone for this page: Chrome, Edge or Safari on this computer. An app's built-in browser may refuse the microphone; open the page in Chrome then.

## Talking with Jarvis

Click the Jarvis orb and speak. After a pause of about 0.8 s what you said is sent by itself as a `message`, and
Jarvis's reply to it is read out; then it listens again. Click the orb again, or press Escape, to stop the mic and the
speech at once. After 2 minutes of silence it stops by itself (10 minutes if a reply is still awaited).

- **Speech is never an approval.** It is only ever sent as `message`, whatever was said.
- With an item or ticket panel open, the message carries its `itemId` or `ticketKey`.
- Only replies that answer this conversation are spoken (`reply --to <id>`). Others are shown.
- After 10 s without a reply it says "On it" once.
- To interrupt, click the orb, press Escape or, with the natural voice, just speak and then say what you want once
  it is quiet: see [Interrupting](#interrupting).
- Silence, noise and the phrases whisper invents for them ("thank you", "you") are not sent.
- Words and state show under the map and on the orb: listening, hearing you, thinking, speaking.

With the natural voice installed, replies are read by Kokoro in the page. The "Natural voice" box by the talk bar turns
it off, and the browser remembers that. The voice is British: Kokoro has no Indian English one. Replies are
given to it in pieces of at most 60 characters. If loading takes over 8 s, or making a piece that is due takes over 8 s
from when it was begun, or Kokoro fails, the system voice reads on from that piece and the page says so; the next
conversation tries again.

The system voice is the browser's, about 60 words at a time, only with voices that run on this computer (en-IN, then
en-GB, then any English); with none, and no natural voice, replies are only shown. Code, tables, URLs, paths and hashes are left out, and a reply that
looks like it holds a secret or an email address is replaced by a notice. This is pattern matching, not a guarantee.

Code: `web/src/voice/listen.ts` (the open mic), `speech.ts` and `detector.ts` (is it speech), `talk.ts` (the
conversation), `turns.ts` (who has the floor), `voice.js` (speaking), `natural.ts` and `natural.worker.ts` (Kokoro). Transcription is the same as for
dictation, below.

### Telling speech from noise

Silero VAD judges every 32 ms of sound: speech starts at a chance of 0.5 and goes on down to 0.35. The text is fetched
after 0.3 s of silence and sent after 0.8 s. The sound is kept from the first voiced frame that no such pause has
followed, so a short first word is not lost. If the detector cannot load or falls about 3 s behind, loudness decides
instead, with a pause of 1.1 s, and the page says so.

### Interrupting

**Nothing the mic picks up while Jarvis can be heard, or in the 0.7 s after its sound has ended, is ever turned into
text or sent, nor is speech that began then, until you have paused for 0.3 s.** So speaking over Jarvis only stops it; what you say on top of it is not heard. Say it once it is quiet.

With the natural voice, the mic is still judged while Jarvis speaks, but not kept. When at least 8 of the last 15 frames
(0.26 s within 0.48 s) are speech with a chance of 0.8 or more, Jarvis stops, drops the rest of the reply and anything
queued after it, and says on screen that it stopped and is listening. A knock or a cough is shorter or scores lower. New
replies wait until you have spoken, or until it is clear that nobody will.

- "Can be heard" is taken from the sound the page plays (`natural.ts`), not from what is queued. In a gap of more than
  0.7 s between two pieces of a reply the mic is open: what you say there also stops Jarvis, and is sent.
- The 0.7 s (`TAIL_SECONDS` in `turns.ts`) are for the sound to leave the speakers, which wireless ones do up to about
  0.3 s late, fade in the room and come back through the mic. They also follow a reply that ended by itself.
- After the 0.7 s, there must be a silence of 0.3 s (`ONSET_SILENCE_SECONDS`) before anything counts as said. If you talk
  on while Jarvis stops, or begin too soon after it ends, all of that is dropped, so "don't delete it" cannot arrive as
  "delete it". The page asks you to pause and say all of it, then says when to. A pause of 0.3 s or more in the middle
  of a sentence also counts, so wait for the page.

The browser takes the natural voice out of what the mic hears, but not always completely, so Jarvis may stop itself. If
nothing that gets sent is begun within 4 s after the 0.7 s, or after the pause you were asked for, the stop counts as false. After two false stops in one
conversation, speaking no longer interrupts until the next conversation: the mic is ignored while Jarvis speaks, and the
page says so and advises headphones. So an echo in the room can cut Jarvis off at most twice, with the replies still
to be read in Conversation, and never becomes a message. This assumes that the echo has faded after 0.7 s.

With the system voice, or without the detector, the mic is ignored until 0.7 s after Jarvis has finished, and the same
silence must follow.

- **Assumption:** the browser cannot take the system voice out of what the mic hears, because it is not played by the
  page. To confirm it, let the system voice read a long reply through the speakers while recording the mic with echo
  cancellation on, and listen for the voice in the recording.
- **Assumption:** the browser does take the natural voice out well enough, in a real room, that Jarvis does not stop
  itself. Tests without speakers cannot show this. To confirm it, turn the volume up, ask for a long reply and stay
  silent: it must read to the end. Then speak over it: it must stop. If it stops by itself, use headphones or turn the
  natural voice off.
- **Assumption:** 0.7 s is enough; it was not measured in a room. To confirm it, turn the volume up, let a reply end and
  stay silent: nothing may appear as said by you.

### What the page is allowed to do for this

Both models run in the page as WebAssembly, so the server's rules changed in three places. Nothing may come from elsewhere:

- `script-src` has `'wasm-unsafe-eval'`: compile WebAssembly. It does not allow `eval`. There is still no `blob:`, no
  `unsafe-eval` and no inline script, and `connect-src` is still `'self'`.
- The page's own `.wasm`, `.onnx` and `.mjs` files are served, and `GET /voice` (is the natural voice installed) and
  `GET /voice/kokoro/<file>`, for a fixed list of files, with the same checks as every other request.
- `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` are stricter than before.
  The browser gives Kokoro several threads only with them; with one thread it is slower than speech.

Both load only when a conversation starts. The static demo has neither.

### Licences

| Part                                                         | Licence                                    |
| ------------------------------------------------------------ | ------------------------------------------ |
| `@ricky0123/vad-web` 0.0.31                                  | ISC, as declared; no licence file inside   |
| Silero VAD model, shipped in that package                    | MIT                                        |
| `onnxruntime-web`                                            | MIT                                        |
| `kokoro-js` 1.2.1, `@huggingface/transformers` 3.8.1, Kokoro | Apache-2.0                                 |
| `phonemizer` 1.2.1, needed by `kokoro-js`                    | Apache-2.0, as declared, **but see below** |

`phonemizer` contains eSpeak NG compiled to WebAssembly, and eSpeak NG is GPL-3.0. This repository holds only its own
source, and running the page on your own computer is no problem. Giving someone else the built page (`web/dist`) would
be passing on eSpeak NG too, under the GPL's terms. The static demo does not contain it.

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
`whisper-server` holds about 750 MB while it runs.

In a conversation, from the end of speech to the line in the inbox, median of 6 runs each, taken in turns in a headless
browser on a busy laptop (load average 42 to 131):

| When you speak          | By loudness | With the detector |
| ----------------------- | ----------- | ----------------- |
| 8 s after the click     | 1.48 s      | 1.28 s            |
| At once after the click | 1.37 s      | 1.31 s            |

About 0.9 s of that is whisper. When `whisper-server` has to load its model on a busy computer the first message can
take much longer: 3.2 s and 16.4 s were seen, one each.

The natural voice, four threads, load average 20 to 54: a reply is heard 4.0 s after it arrives (median of 5), and
a second of speech takes 1.1 s to make (0.95 to 1.2). Above 1.0 there are gaps between sentences. On a quieter computer
it is faster; with one thread it took about 2 s for each second.

Time to make one piece, four of each size, load average 17 to 24:

| Characters | Speech | To make      |
| ---------- | ------ | ------------ |
| 47         | 3.6 s  | 3.2 to 4.1 s |
| 58         | 4.1 s  | 3.6 to 4.9 s |
| 79         | 5.2 s  | 4.6 to 6.5 s |

Hence at most 60 characters, and a limit of 8 s.

With the choice off, audio exists only as a private (0600) temp file in the data folder while it is transcribed.
Neither audio nor text is logged. Product and ticket names from `work.json` are passed to whisper as hints.
