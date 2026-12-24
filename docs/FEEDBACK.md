# Feedback log

What the owner asked for and where it was handled. One line per ask. IDs are never renumbered or reused. Status is `open`, `in progress`, `done` or `dropped by owner`; only the owner drops a line. This repository is public: no personal data and nothing about private projects.

| ID   | Date       | Ask                                                                                 | Status      | Handled in                                                                               |
| ---- | ---------- | ----------------------------------------------------------------------------------- | ----------- | ---------------------------------------------------------------------------------------- |
| F-1  | 2026-12-21 | Show the running sessions as a live picture on localhost                            | done        | [README](../README.md)                                                                   |
| F-2  | 2026-12-21 | Both an orb and a tree                                                              | done        | `web/src/graph/`                                                                         |
| F-3  | 2026-12-21 | Talk to it by voice                                                                 | done        | [VOICE.md](../VOICE.md)                                                                  |
| F-4  | 2026-12-22 | The first level shows projects, not branches                                        | done        | `tree.mjs`                                                                               |
| F-5  | 2026-12-22 | A thin top bar: icons, with the details on hover                                    | done        | `web/src/Header.tsx`, `web/src/bar/`                                                     |
| F-6  | 2026-12-22 | The logo in the bar and in the browser tab                                          | done        | `web/src/Header.tsx`, `web/icons.mjs`                                                    |
| F-7  | 2026-12-22 | Make it public, with nothing personal in it                                         | done        | 869a6fd                                                                                  |
| F-8  | 2026-12-22 | Setup instructions                                                                  | done        | [README](../README.md)                                                                   |
| F-9  | 2026-12-22 | Made-up project names in the demo                                                   | done        | `demo.mjs`                                                                               |
| F-10 | 2026-12-22 | One source for every copy                                                           | done        | this repository, used as a git submodule                                                 |
| F-11 | 2026-12-22 | A live demo at its own address                                                      | done        | [#1](https://github.com/itsharsh/jarvis/pull/1), [the demo](https://jarvis.itsharsh.com) |
| F-12 | 2026-12-22 | "Want to build yours? Find the instructions here" in the demo                       | done        | [#2](https://github.com/itsharsh/jarvis/pull/2)                                          |
| F-13 | 2026-12-22 | A post about Jarvis, with a short video                                             | in progress | see Open items                                                                           |
| F-14 | 2026-12-24 | Use it from a phone, which may read and answer cards but never approve a big step   | open        | see Open items                                                                           |
| F-15 | 2026-12-24 | The natural voice is an optional download and is not shipped with Jarvis (GPL part) | in progress | [#6](https://github.com/itsharsh/jarvis/pull/6)                                          |

## Open items

- Interrupt Jarvis by speaking, and the optional natural voice: [#6](https://github.com/itsharsh/jarvis/pull/6), a draft.
- Deploy the hosted demo by hand only: [#9](https://github.com/itsharsh/jarvis/pull/9), waits for the owner to merge it.
- Phone access (F-14): not started; it comes after #6 and runs on the owner's own computer.
- The post (F-13): a draft is ready; the owner edits and publishes it.

## Blockers

- #6 needs a two-minute try by the owner in a real room with the speaker on: does Jarvis stop because it hears its own voice?
