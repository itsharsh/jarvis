// Pure: what the tokens would cost at list prices. An estimate: tool fees and discounts are not in it.
// USD per million tokens: input, output, 5-minute cache write, 1-hour cache write, cache read.
// Source: https://platform.claude.com/docs/en/about-claude/pricing (checked 2026-12-22)
const PRICES = {
  'claude-fable-5-2': [8, 40, 10, 16, 0.2],
  'claude-fable-5-1': [10, 50, 12.5, 20, 0.25],
  'claude-fable-5': [10, 50, 12.5, 20, 1],
  'claude-opus-5-6': [4, 20, 5, 8, 0.2],
  'claude-opus-5-5': [4, 20, 5, 8, 0.2],
  'claude-opus-5': [5, 25, 6.25, 10, 0.5],
  'claude-opus-4-8': [5, 25, 6.25, 10, 0.5],
  'claude-opus-4-7': [5, 25, 6.25, 10, 0.5],
  'claude-opus-4-6': [5, 25, 6.25, 10, 0.5],
  'claude-opus-4-5': [5, 25, 6.25, 10, 0.5],
  'claude-opus-4-1': [15, 75, 18.75, 30, 1.5],
  'claude-opus-4': [15, 75, 18.75, 30, 1.5],
  'claude-sonnet-5-6': [2, 10, 2.5, 4, 0.1],
  'claude-sonnet-5-5': [2, 10, 2.5, 4, 0.1],
  'claude-sonnet-5': [2, 10, 2.5, 4, 0.2],
  'claude-sonnet-4-6': [3, 15, 3.75, 6, 0.3],
  'claude-sonnet-4-5': [3, 15, 3.75, 6, 0.3],
  'claude-sonnet-4': [3, 15, 3.75, 6, 0.3],
  'claude-haiku-5-5': [0.1, 0.5, 0.125, 0.2, 0.01],
  'claude-haiku-4-5': [1, 5, 1.25, 2, 0.1],
};
const UNKNOWN = PRICES['claude-opus-5']; // a model newer than this table
const LONGEST_FIRST = Object.keys(PRICES).sort((a, b) => b.length - a.length);
const LONG_PROMPT = 100_000; // Haiku 5.5 costs five times as much above this

/** USD for one message. */
export function costOf(model, usage = {}) {
  if (!model || model === '<synthetic>') return 0;
  const name = model.replace(/\[.*\]$/, '');
  const key = LONGEST_FIRST.find((k) => name === k || name.startsWith(`${k}-`));
  const [input, output, write5m, write1h, read] = PRICES[key] ?? UNKNOWN;
  const fresh = usage.input_tokens ?? 0;
  const cached = usage.cache_read_input_tokens ?? 0;
  const written = usage.cache_creation_input_tokens ?? 0;
  const hour = usage.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  const long = key === 'claude-haiku-5-5' && fresh + cached + written > LONG_PROMPT ? 5 : 1;
  const fast = usage.speed === 'fast' ? 2 : 1;
  const sum =
    fresh * input +
    (usage.output_tokens ?? 0) * output +
    Math.max(0, written - hour) * write5m +
    hour * write1h +
    cached * read;
  return (long * fast * sum) / 1e6;
}

/** The day on this computer's clock, as text that sorts. */
export function dayOf(ms) {
  const d = new Date(ms);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
}

const cents = (usd) => Math.round(usd * 100) / 100;
const over = (name, usd, limit) =>
  usd >= limit ? `The ${name} is reached: about $${usd.toFixed(2)} of $${limit}.` : undefined;

/**
 * Spend against the limits. Only ticket work counts for the day; the rest is shown but blocks nothing.
 * `blocked` says why work cannot be started, on the page and on the server alike.
 */
export function budget({ all, tickets }, { dayLimit, ticketLimit }) {
  const day = Object.values(tickets).reduce((sum, t) => sum + t.today, 0);
  const today = cents(day);
  return {
    day: {
      today,
      notCounted: cents(Math.max(0, all - day)),
      dayLimit,
      ticketLimit,
      blocked: over('daily limit for ticket work', today, dayLimit),
    },
    ticket(key) {
      const spent = cents(tickets[key]?.usd ?? 0);
      return { spent, blocked: over('ticket limit', spent, ticketLimit) };
    },
  };
}

/** Each agent's cost goes once, to the first shown ticket its task names, else to the one its parent's task names. */
export function perTicket(agents, isTicket) {
  const sums = {};
  for (const { titles, usd, today } of agents) {
    const key = titles.flatMap((t) => t?.match(/\b[A-Z][A-Z0-9]{1,9}-\d+\b/g) ?? []).find(isTicket);
    if (!key) continue;
    const sum = (sums[key] ??= { usd: 0, today: 0 });
    sum.usd += usd;
    sum.today += today;
  }
  return sums;
}
