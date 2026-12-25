# Jarvis

A live map of work and the Claude Code agents doing it: product, vertical, ticket, repo, agent. This computer only, no model calls.

## Try it

You need Node 22.12 or newer, git, and Chrome or Firefox. Tested on macOS.

```sh
git clone https://github.com/itsharsh/jarvis.git jarvis
cd jarvis
npm install
npm run demo      # http://jarvis.localhost:3060
```

The demo shows invented projects and agents on an 18 second loop. It reads and writes none of your files: what you send from the page stays in memory. `JARVIS_PORT` changes the port.

## Host the demo

`npm run build:demo` writes `web/dist-demo`: the demo as plain files, with no server. The story runs in the visitor's page, what they type stays there, and the page can connect nowhere. `vercel.json` holds the build and the headers for Vercel; any static host works. Pushes and merges do not deploy the hosted demo, because every automatic build uses up the daily Vercel limit: it is deployed by hand on request, with **Deployments → Create Deployment** in Vercel and the branch `main` (**Redeploy** repeats an existing deployment), or by merging a pull request that sets `git.deploymentEnabled` back to `true` for a while.

## Set it up on your own work

It shows the [Claude Code](https://claude.com/claude-code) sessions on this computer that were started in the folders you name, and their subagents.

1. Put a `jarvis.config.json` in the folder that **holds** the clone (next to the `jarvis` folder, not inside it):

   ```json
   { "roots": ["~/Projects"] }
   ```

2. In the `jarvis` folder: `npm install`, then `npm run build && npm start`
3. Open http://jarvis.localhost:3011
4. Start a Claude Code session in one of those folders and name it `Jarvis` (`/rename Jarvis`): it becomes the centre.
5. To have it answer what you send from the page, give it this, with your own path to the clone:

   ```text
   You are Jarvis. Read README.md and VOICE.md in ~/code/jarvis. In the background, watch
   ~/.jarvis/inbox.jsonl for new lines. Answer each with `node ~/code/jarvis/channel.mjs reply --to <id>`
   (text on stdin). Only an `approve` line approves anything. Keep work.json and board.json in
   ~/.jarvis up to date as the work changes.
   ```

Without any more than this you see sessions and agents.

## Add your tickets and to-dos

All of these are optional files. Put them in the data folder (`~/.jarvis`, or your `data` setting), which must not be inside a git repository. You can write them by hand, ask the Jarvis session to, or generate them from your tracker with your own script. Changes show within a second; a half-written file keeps the last good one.

`work.json`: products, their parts, tickets and repositories.

```json
{
  "at": 1800000000000,
  "products": [
    {
      "name": "My shop",
      "verticals": [
        {
          "name": "My shop",
          "match": ["shop"],
          "items": [],
          "tickets": [
            {
              "key": "SHOP-1",
              "title": "Add a basket",
              "status": "In Progress",
              "inSprint": true,
              "url": "https://example.com/tickets/SHOP-1",
              "items": ["T1"],
              "repos": [{ "name": "me/shop-web", "mr": "https://example.com/pull/7", "mrStatus": "open" }]
            }
          ]
        }
      ]
    }
  ]
}
```

- `key` is 2 to 8 capital letters, a dash and a number. Only tickets in progress or with `inSprint` are drawn on the map.
- A vertical is a part of a product. For a product without parts, give its one vertical the product's own name. `match` lists words that put an agent under it when its task uses them. `items` names board items that belong there.
- `repos[].name` should end in the repository's folder name. `mr` is the pull or merge request.

`board.json`: what needs doing.

```json
{
  "at": 1800000000000,
  "items": [
    {
      "id": "T1",
      "title": "Pick a payment provider",
      "ask": "Two providers fit. Which one?",
      "prio": "P1",
      "mins": 10,
      "quick": false,
      "ticket": "SHOP-1"
    }
  ]
}
```

Only `id` and `title` are required. `prio` sorts (`P0` first), `mins` is how long it takes you, `quick` puts it under Quick unblocks, and `due` is a `YYYY-MM-DD` date.

Without `work.json`, a Markdown checklist named by the `tracker` setting gives the to-dos: `##` headings group them, and `- [x] ID` closes one.

```markdown
## This week

- [ ] T2 Write the release note
- [x] T3 Fix the sign-up form
```

`followups.json` is under [Follow-ups](#follow-ups). `sessions.json` (old sessions to close) is read by `parseSessions` in `data.mjs`.

## Inside your own AI repository

If you keep your rules for agents in a repository of your own, add this one as a submodule of it:

```sh
cd my-ai-repo
git submodule add https://github.com/itsharsh/jarvis.git jarvis
echo '{ "roots": ["~/Projects"] }' > jarvis.config.json
cd jarvis && npm install && npm run build && npm start
```

Commit `.gitmodules`, `jarvis` and `jarvis.config.json` in your repository. On another computer: `git submodule update --init`.

## Working on it

```sh
npm run dev                                  # hot reload
npm test && npm run lint && npm run typecheck
```

## Settings

The code is shared; what differs per setup goes in `jarvis.config.json` in the folder that holds this repository (it is usually a submodule), or the file named by `JARVIS_CONFIG`. Never commit one here.

```json
{
  "name": "Jarvis",
  "host": "jarvis.localhost",
  "port": 3011,
  "data": "~/.jarvis",
  "roots": ["~/Projects"],
  "tracker": "~/notes/todo.md",
  "containers": [],
  "words": [],
  "ticketLimit": 25,
  "dayLimit": 50,
  "toolRepos": [],
  "background": [],
  "refresh": { "command": ["node", "~/refresh-board.mjs"], "everyMinutes": 5 }
}
```

`name` is also the Claude Code session at the centre. Only sessions started in `roots` are shown. `containers` are folders that only hold repositories, and `words` help dictation. The limits are in USD. `toolRepos` names the repositories of the setup itself. `background` lists folders inside `roots` whose sessions only keep things running: a path, or `{ "path": "~/Projects/checker", "name": "Checker", "about": "What it does" }`. `refresh` is the program that brings `board.json` up to date: the console starts it without a shell every `everyMinutes`, and when you open an item whose copy is over a minute old. It must end with code 0 when it worked and leave the old copy alone when it did not. Without it, nothing is refreshed. `tracker` is `null` (none) by default, and so are `refresh`, `background`, `words`, `containers` and `toolRepos` empty; `roots` is empty too, so nothing is watched until you set it. Folders named `Repositories`, `repos` or `worktrees` are always treated as holding repositories.

These environment variables are read:

| Variable                                       | What it does                                               |
| ---------------------------------------------- | ---------------------------------------------------------- |
| `JARVIS_CONFIG`                                | the settings file; set it empty to use none                |
| `JARVIS_PORT`, `JARVIS_DATA`, `JARVIS_TRACKER` | win over `port`, `data` and `tracker`                      |
| `JARVIS_ROOTS`                                 | wins over `roots`; folders separated by `:`                |
| `JARVIS_SILENT_MINUTES`                        | after how long without a word an agent shows as silent (5) |
| `CLAUDE_CONFIG_DIR`                            | where Claude Code keeps its sessions (`~/.claude`)         |
| `JARVIS_WHISPER_*`                             | speech to text, see [VOICE.md](VOICE.md)                   |

## Using it

Click a card for its panel, or the orb to talk with Jarvis; with the optional natural voice you can stop it by speaking ([VOICE.md](VOICE.md)). Arrow keys move between cards, Enter opens one, Escape closes it.

The top bar writes out only what is working and what needs you. The rest are icons: hover or focus one for its words. On a phone, tap an icon that only informs, or hold one that does something; there the bar writes out only what needs you. A problem always shows a `!` on its icon.

Click "N need you" for the list of what to do first: every P0, then the first three each of the quick unblocks, the P1s and everything else, with the others behind a button. Each row opens the place where it is answered. The map writes out the most important items and tickets by the same rule, as far as there is room; the others, and the sessions to close, stay as points. An alert that repeats is named once.

The map shows the tickets that are in progress or in the current sprint; the rest are one entry in the top bar. Action board items hang on two branches of the hub, Quick unblocks and Action board, and the tickets they belong to list them in their panel.

**Background** in the top bar lists what runs behind the map: sessions in the `background` folders, and the commands, servers and watchers that sessions started. It warns when one failed in the last hour, or when a `background` folder has had no session for 5 minutes. The hub session and agents always stay on the map.

## Quick decisions

The top bar shows how many questions wait in the deck (nothing when none do): one card at a time, the ones that unblock agents first. Number keys choose, S skips, Escape closes. The last choice on every card with options is **Other**: it opens a field for an answer in your own words, up to 500 characters, sent with Enter or Send; Escape closes the field. A skipped card goes to the back and returns the next time the deck opens. A card never approves anything by being answered: a question on an item with an `action` shows the action and the whole draft, with their own approval button after it, and that approval is refused if the question, action or draft has changed since it was shown. The card on screen stays until it is answered or skipped; if it is reworded or withdrawn meanwhile, the deck says so before moving on.

A question filed with `node channel.mjs ask ID` takes two optional fields: `unblocks` (`true` when agent work waits for it) and `kind`:

| `kind`       | Options                                                    | Answer sent in the `decision` message |
| ------------ | ---------------------------------------------------------- | ------------------------------------- |
| `choice`     | yours, or none (the default)                               | `optionId` and/or `text`              |
| `yesno`      | built in; `{ "id": "yes", "detail": "…" }` adds a line     | `optionId`: `yes` or `no`             |
| `yesnomaybe` | the same, with `maybe`                                     | `optionId`, or `maybe: true`          |
| `multi`      | yours, 2 to 12, ids up to 80 characters, details up to 600 | `optionIds`                           |
| `docupdate`  | `actions`, see [below](#text-for-a-page-elsewhere)         | `optionId`, except for publishing     |

```json
{ "questions": [{ "id": "paint", "question": "Paint the gate?", "kind": "yesno", "unblocks": true }] }
```

An answer typed under **Other** is `other: true` with the words in `text`, and on a `multi` card also the `optionIds` picked. The server stores the words as one line: line breaks and control characters become spaces and `|` becomes `/`, so a script can copy answers into a file with one `|`-separated line each. It refuses empty words and more than 500 characters.

`maybe` means "tell me more": it is never consent, and the question stays open, out of the deck, until it is filed again with different words. Each answer carries `rev`, the stamp of the wording it answers; the server refuses one that no longer matches.

### Text for a page elsewhere

A `docupdate` question proposes a text for a page such as a wiki. You edit the text on the card and choose what happens to it. Jarvis Work never contacts that page: it records the choice, and the Jarvis session does the writing.

```json
{
  "questions": [
    {
      "id": "seed-trays",
      "kind": "docupdate",
      "question": "Add the seed trays to the garden guide?",
      "target": { "title": "Garden guide", "url": "https://wiki.example/garden-guide" },
      "current": "Sow outdoors in April.",
      "proposed": "Sow in trays in March, then plant out in May.",
      "note": "The guide does not mention trays yet.",
      "place": "After \"Sowing\"",
      "actions": ["publish", "covered", "skip"]
    }
  ]
}
```

- `question`, `target` and `proposed` are required. `url` is http or https, up to 1000 characters, without a user name or password; `title` is one line, up to 200. `current` (what the page says now, read-only), `proposed` and `note` take up to 4000 characters. `place` is one line, up to 300, and can be edited.
- `actions` picks the buttons and their order; without it all four show: `publish` (Publish this text), `covered` (Already covered), `keep` (Keep as is) and `skip` (Don't update).
- Publishing is an approval, so it is the only button that writes an `approve` line. It carries `questionId`, `rev`, `action` (`Publish this text to “Garden guide”`), `target` (the address), `place` unless it is empty, and `text`, exactly as it stood on the card. It allows that text on that page and nothing else.
- The server refuses it if anything filed for the question has changed since the card was shown, or if the question already has an answer.
- The other buttons write a `decision` with `optionId`. After any of them the card does not come back, `skip` included: to ask again, file it with a new `id`. "Next card" in the deck is what leaves it for later.

### Using the deck elsewhere

`web/src/deck` is self-contained: it needs React and nothing from the rest of the app. Import from `deck/index.ts`.

| Prop          | Meaning                                                                                                               |
| ------------- | --------------------------------------------------------------------------------------------------------------------- |
| `cards`       | the open cards: `id`, `kind`, `question`, and optionally `version`, `about`, `context`, `options`, `unblocks`, `rank` |
| `onAnswer`    | `(card, answer) => Promise<void>`; reject to keep the card and show why                                               |
| `onClose`     | the deck was closed; stop rendering it                                                                                |
| `renderExtra` | optional: `(card, turn) => node`, anything else to show on a card                                                     |
| `title`       | optional heading, "Quick decisions" by default                                                                        |
| `maxNote`     | optional longest note, 4000 by default                                                                                |

A card that has just appeared ignores clicks and answer keys for `SETTLE_MS` (600 ms), as do the second click of a double click, a held key and a press that began on the card before; this covers whatever `renderExtra` shows too.

It brings its own layout (`deck.css`) and takes its looks from the host's `modal`, `button`, `options`, `option`, `badge`, `composer__box` and `callout` classes and CSS variables. For `yesno` and `yesnomaybe` cards the host passes the options, with the ids `yes`, `no` and `maybe`. The deck adds "Other" itself; its answer is `{ other: true, text }`, with `optionIds` on a `multi` card.

A `custom` card has no answers of its own: `renderExtra` shows them, and calls `turn.submit(() => Promise<void>)` to answer. It runs one at a time (`turn.busy` meanwhile); resolving removes the card, rejecting keeps it and shows why.

```tsx
import { Deck, type Card } from './deck';

const cards: Card[] = [
  {
    id: 'paint',
    kind: 'multi',
    question: 'Which colours?',
    options: [
      { id: 'red', label: 'Red' },
      { id: 'blue', label: 'Blue' },
    ],
  },
];

<Deck cards={cards} onAnswer={(card, answer) => save(card.id, answer)} onClose={close} />;
```

## Spend

The cost icon in the top bar gives today's spend on tickets, and each ticket its own, next to the limits; Start is refused once one is reached. The rest of the day's spend is shown as not counted and blocks nothing. Running agents are not stopped.

It is an estimate: tokens in the transcripts at list prices (`cost.mjs`), without tool fees, discounts or plan allowances. It is recounted every 15 seconds. The day is the computer's own, and covers every session started in `roots`, ended ones too. A ticket's spend is that of the agents whose task, or whose parent's task, names its key; an agent that names two counts once, for the first one on the map. Work the main session does itself is not counted, nor is that of an agent whose file and shell calls are mostly in `toolRepos`. A git worktree outside those folders is not recognised as one of them, so its work still counts.

## What it reads

- `~/.jarvis/work.json` (products, verticals, tickets, repos) and `board.json` (action items), written by Jarvis. A half-written file keeps the last good one. Changes show within a second. For a product without parts, give its one vertical the product's own name: its tickets then hang right on the product.
- `followups.json`, see [Follow-ups](#follow-ups).
- Without `work.json`, the open checkboxes in the session tracker (`tracker`).
- `~/.claude/sessions/*.json` and each session's subagents. These are Claude Code internals and can change with an update.

Prompts, commands and file paths are not sent to the page, nor are replies except those Jarvis writes for it. Finished agents stay dimmed under their ticket until it closes.

## Follow-ups

What you are waiting on other people for, on a branch of its own. It is read from an optional `~/.jarvis/followups.json`; without the file, or with nothing open, there is no branch. Nothing here counts as needing you.

```json
{
  "at": 1800000000000,
  "items": [
    {
      "id": "F1",
      "kind": "approval",
      "title": "Approval for the lock change",
      "waitingFor": "Another team",
      "since": 1799500000000,
      "url": "https://example.com/merge/1",
      "ticket": "EX-1",
      "about": "One approval is needed before it can merge.",
      "nudge": "Could someone take a look when there is a moment?",
      "done": false
    }
  ]
}
```

- `at` is when the list was last checked. `kind` is `approval`, `reply`, `review` or `other`. Only `id` and `title` are required; an item without `since` shows no age.
- `id` is letters, digits, `.`, `_`, `:` or `-`. Do not reuse one, nor take one from `board.json`: answers are matched by it.
- After three working days (Monday to Friday) an item is marked as due for a reminder. The page copies `nudge` for you; it never sends anything.
- "Got it, no longer waiting" writes a `done` message with the item's id to the inbox. Jarvis then sets `done: true`; until it does, the item stays hidden.
- A file that stays unreadable is named on the page, and the last good list is kept.

## What it writes

Only `POST /inbox` (your messages, answers and approvals) and `POST /dictate` (speech to text). See [VOICE.md](VOICE.md).

## Layout

| Folder                           | Holds                                              |
| -------------------------------- | -------------------------------------------------- |
| `*.mjs`                          | the server: scanning, data files, inbox, dictation |
| `shared/types.ts`                | the shape of the data the page receives            |
| `web/src/graph`                  | the 3D map; `scene.ts` is pure and tested          |
| `web/src/deck`                   | the reusable card deck                             |
| `web/src/panels`                 | item, ticket, agent and conversation panels        |
| `web/src/theme`                  | design tokens; the rules are in `DESIGN.md`        |
| `web/src/hooks`, `web/src/voice` | live stream, speech, voices, microphone            |

## Security

The server listens on loopback and refuses other hosts and origins. The built page runs under a strict policy: own scripts, WebAssembly, styles and fonts only.
`npm run dev` also allows inline scripts and styles, because Vite's hot reload needs them.

## Third-party

The repository holds no font or picture files from others; `npm install` fetches the packages. The built page ships these, and what they depend on:

| Package                                                                                  | Licence                                                                                                         |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `react`, `react-dom`, `three`, `@react-three/fiber`, `motion`                            | MIT                                                                                                             |
| `@fontsource-variable/geist`, `@fontsource-variable/geist-mono` (fonts)                  | OFL-1.1                                                                                                         |
| voice: `@ricky0123/vad-web`, `onnxruntime-web`, `kokoro-js`, `@huggingface/transformers` | see [VOICE.md](VOICE.md#licences): `kokoro-js` brings GPL-3.0 code, which matters if you pass the built page on |

Development tools are listed in `package.json`, each under its own licence.

## Author and licence

Designed and developed by Harsh Kumar Singh: [itsharsh.com](https://itsharsh.com), [GitHub](https://github.com/itsharsh), [LinkedIn](https://www.linkedin.com/in/its-harsh).

[MIT](LICENSE). You may use, change and share it, but every copy must keep the copyright notice in `LICENSE`.
