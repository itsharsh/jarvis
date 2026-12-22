// Pure: open checklist items from the session tracker, grouped by heading. Carried items come first.
export const CARRIED = 'Needs a decision';

export function parsePending(markdown) {
  const groups = [];
  let group = null;
  for (const line of markdown.split('\n')) {
    const heading = line.match(/^#{2,3} (.+)/);
    if (heading) {
      const carried = heading[1].startsWith('Carried');
      group = { title: carried ? CARRIED : heading[1].replace(/^\d+ /, ''), items: [] };
      groups[carried ? 'unshift' : 'push'](group);
      continue;
    }
    const item = line.match(/^- \[ \] (?:([A-Z]+\d+(?:\.\d+)?) )?(.+)/);
    if (item && group) group.items.push({ id: item[1] ?? '', text: item[2].replace(/`|\*\*/g, '') });
  }
  return groups.filter((g) => g.items.length);
}

export const closedIds = (markdown) => [...markdown.matchAll(/^- \[x\] ([A-Z]+\d+(?:\.\d+)?) /gim)].map((m) => m[1]);
