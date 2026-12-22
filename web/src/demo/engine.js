// The server's demo without the server: the same story and the same assembly, run in the visitor's page.
import { assemble } from '../../../assemble.mjs';
import { parseBoard, parseFollowups, parseWork } from '../../../data.mjs';
import { DEFAULTS } from '../../../defaults.mjs';
import { createDemo } from '../../../demo.mjs';

export function createDemoConsole({ now = Date.now } = {}) {
  const { roots, scan, readData, channel } = createDemo({ now });
  const read = async (name, parse) => parse(await readData(name));
  return {
    async snapshot() {
      const [{ sessions, spend, lastIn }, board, work, followups, talk] = await Promise.all([
        scan(),
        read('board.json', parseBoard),
        read('work.json', parseWork),
        read('followups.json', parseFollowups),
        channel.read(),
      ]);
      return assemble({
        sessions,
        spend,
        lastIn,
        board,
        work,
        sessionList: null,
        followups,
        talk,
        roots,
        silentMs: 5 * 60_000,
        hubName: DEFAULTS.name,
        now,
      });
    },
    send: (entry) => channel.append(entry),
  };
}
