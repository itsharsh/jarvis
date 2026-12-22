// Pure: what the owner is waiting on other people for, longest wait first, with each wait's age.
const REMIND_AFTER = 3; // working days, Monday to Friday

/** The local calendar day, as a day number. */
const dayOf = (ms) => {
  const d = new Date(ms);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;
};

/** Weekdays after the day of `since`, up to and including the day of `now`. */
export function workingDays(since, now) {
  let count = 0;
  for (let day = dayOf(since) + 1; day <= dayOf(now); day += 1) {
    const weekday = new Date(day * 86_400_000).getUTCDay();
    if (weekday !== 0 && weekday !== 6) count += 1;
  }
  return count;
}

function age(since, now) {
  const days = Math.max(0, dayOf(now) - dayOf(since));
  return days ? `${days} day${days === 1 ? '' : 's'}` : 'today';
}

/**
 * The items still waited for. One the owner let go from the page stays away until the file lists it
 * again with a later `since`, so it does not come back before the file has caught up.
 */
export function openFollowups(list, answers, now) {
  const letGo = (i) => answers.some((a) => a.type === 'done' && a.itemId === i.id && a.at >= i.since);
  return (list ?? [])
    .filter((i) => !i.done && !letGo(i))
    .sort((a, b) => (a.since || Infinity) - (b.since || Infinity) || 0)
    .map((i) => ({
      ...i,
      checkedAt: list.at,
      age: i.since ? age(i.since, now) : '',
      remind: Boolean(i.since) && workingDays(i.since, now) >= REMIND_AFTER,
    }));
}
