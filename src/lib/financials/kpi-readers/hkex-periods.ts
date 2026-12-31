// The period a column heading or a phrase stands for, in the forms Hong Kong results use.
export const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
export const MONTH = "(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)\\b\\.?";

export const monthEnd = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
/** A day the month doesn't have ("29 February 2025", from a heading for several years) is its last day. */
export const iso = (year: number, month: number, day: number) => `${year}-${String(month).padStart(2, "0")}-${String(Math.min(day, Number(monthEnd(year, month).slice(8)))).padStart(2, "0")}`;
const monthOf = (word: string) => MONTHS.indexOf(word.slice(0, 3).toLowerCase()) + 1;

/** `flow` is the length of the period in months; `at` says the heading speaks of a day. */
export type Heading = { end: string | null; day: [number, number] | null; year: number | null; flows: number[]; at: boolean };

const DATE = `\\b(\\d{1,2})(?:st|nd|rd|th)? (${MONTH}),? ?(20\\d\\d)?|\\b(${MONTH}) (\\d{1,2})(?!\\d),? ?(20\\d\\d)?|\\b(\\d{1,2})[./](\\d{1,2})[./](20\\d\\d)\\b`;
type Found = { month: number; day: number; year: number | null };

/** Every date written in a text, in order. */
export function datesIn(text: string): Found[] {
  return [...text.matchAll(new RegExp(DATE, "gi"))].flatMap((m) => {
    const [month, day, year] = m[1] ? [monthOf(m[2]), Number(m[1]), m[3]] : m[4] ? [monthOf(m[4]), Number(m[5]), m[6]] : [Number(m[8]), Number(m[7]), m[9]];
    return month >= 1 && month <= 12 && day >= 1 && day <= 31 ? [{ month, day, year: year ? Number(year) : null }] : [];
  });
}

const DURATIONS: [RegExp, number][] = [
  [/\b(nine|9)[- ]months?\b|\bfirst three quarters\b|\b9m ?(20)?\d\d\b/i, 9],
  [/\b(six|6)[- ]months?\b|\bhalf[- ]year\b|\b(first|second) half\b|\b[12]h ?(20)?\d\d\b/i, 6],
  [/\b(three|3)[- ]months?\b|(?<!(first three|three|first) )\bquarter(?!s| on| to)\b|\b[1-4]q ?(20)?\d\d\b|\bq[1-4] ?(20)?\d\d\b/i, 3],
  [/\b(twelve|12)[- ]months?\b|\byears? ended\b|\bfor the year\b|\bfull[- ]year\b|\bfy ?(20)?\d\d\b/i, 12],
];
/** A change column, not a period. */
export const CHANGE = /chang|varian|growth|increase|decrease|y\.?o\.?y|q\.?o\.?q|on[- ](year|quarter)\b|(over|to)[- ](year|quarter)|\bpps?\b|%\s*points?|percentage points?|^\s*[+\-±]?\s*%|\bnotes?\b|guidance|target|constant currenc|pro forma/i;

const SHORT = /\b([12])h ?(\d\d|20\d\d)\b|\b([1-4])q ?(\d\d|20\d\d)\b|\bq([1-4]) ?(20\d\d|\d\d)\b|\b(9)m ?(20\d\d|\d\d)\b|\bfy ?(20\d\d|\d\d)\b/i;
const full = (year: string) => (year.length === 2 ? 2000 + Number(year) : Number(year));

export function readHeading(text: string, yearEndMonth = 12): Heading {
  const t = text.replace(/[‘’']/g, "'").replace(/\s+/g, " ").slice(0, 300);
  let flows = DURATIONS.filter(([re]) => re.test(t)).map(([, n]) => n);
  // "The first half of the year ended 30 June" is half a year, whatever the rest of the phrase says.
  if (/\b(half|quarter|months) (of|in) the (financial )?year\b/i.test(t)) flows = flows.filter((n) => n !== 12);
  // "1 January 2026 to 30 September 2026" says its own length.
  const span = new RegExp(`(?:from )?1 (${MONTH}) ?(20\\d\\d) to `, "i").exec(t);
  const dates = datesIn(t), last = dates.at(-1);
  // "July to September 2026" is a quarter; "January to September 2026" is nine months.
  const months = new RegExp(`(?<!\\b\\d\\d? )\\b(${MONTH}) to (${MONTH}),? ?(20\\d\\d)?(?![\\d])`, "i").exec(t);
  if (months && !dates.length) {
    const first = monthOf(months[1]), until = monthOf(months[2]), stated = months[3] ?? /(?<![\d,.])(20\d\d)(?![\d,%])/.exec(t)?.[1];
    const year = stated ? Number(stated) : null;
    return { end: year ? monthEnd(year, until) : null, day: [until, Number(monthEnd(year ?? 2025, until).slice(8))], year, flows: [((until - first + 12) % 12) + 1], at: false };
  }
  if (span && last?.year) flows.push((last.year - Number(span[2])) * 12 + last.month - monthOf(span[1]) + 1);
  const years = [...t.matchAll(/(?<![\d,.])(20\d\d)(?![\d,%])/g)].map((m) => Number(m[1]));
  const at = /\b(as at|as of|at)\b|balance/i.test(t);
  const short = SHORT.exec(t);
  // "3Q26" and the like count quarters of the company's own year, so they only date a calendar year.
  if (short && !last && yearEndMonth === 12) {
    const [, h, hy, q, qy, q2, q2y, nine, ny, fy] = short;
    const month = h ? Number(h) * 6 : q || q2 ? Number(q ?? q2) * 3 : nine ? 9 : 12, year = full(hy ?? qy ?? q2y ?? ny ?? fy);
    return { end: monthEnd(year, month), day: null, year, flows: flows.length ? flows : [12], at };
  }
  // Different dates in one heading can't be told apart.
  const distinct = new Set(dates.map((d) => `${d.month}-${d.day}`));
  if (span) distinct.delete(`${monthOf(span[1])}-1`);
  const year = last?.year ?? (new Set(years).size === 1 ? years[0] : null);
  const day: [number, number] | null = distinct.size === 1 && last ? [last.month, last.day] : null;
  return { end: day && year ? iso(year, day[0], day[1]) : null, day, year, flows: [...new Set(flows)], at };
}
