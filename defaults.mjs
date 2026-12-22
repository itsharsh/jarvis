// The settings of a setup that sets nothing. Also the settings of the demo in the browser.
export const DEFAULTS = {
  name: 'Jarvis', // also the name of the Claude Code session at the centre
  host: 'jarvis.localhost',
  port: 3011,
  data: '~/.jarvis',
  roots: [], // only sessions started in these folders are shown
  tracker: null,
  containers: [], // more folder names that only hold repositories
  words: [], // more words for dictation to expect
  ticketLimit: 25, // USD, an estimate; Start is refused above it
  dayLimit: 50, // for ticket work only
  toolRepos: [], // repositories of the setup itself; work in them is never ticket work
  background: [], // folders inside `roots` whose sessions are listed under Background, not on the map: a path, or { path, name, about }
  refresh: null, // { command: [program, ...arguments], everyMinutes }: brings the board copy up to date
};
