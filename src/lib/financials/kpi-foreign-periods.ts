// The period a column's heading states. A heading that leaves any doubt gives none.

export type Period = { months: 0 | 3 | 12; end: string };
/** The year end as MMDD, and the day of the filing: no period ends after it. */
export type Year = { fiscalYearEnd: string; filed: string };

const NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\b\\.?";
const MONTH_DAY = new RegExp(`\\b${MONTH}\\s{0,2}([0-3]?\\d)(?!\\d)`, "gi"), DAY_MONTH = new RegExp(`\\b([0-3]?\\d)(?:st|nd|rd|th)?[\\s.-]{1,2}${MONTH}`, "gi"), MONTH_YEAR = new RegExp(`\\b${MONTH}[\\s'’-]{1,2}((?:20)?\\d\\d)(?!\\d|,\\s?(?:19|20)\\d\\d)`, "gi");
const month = (word: string) => NAMES.findIndex((n) => n.startsWith(word.slice(0, 3).toLowerCase())) + 1;
const two = (n: number) => String(n).padStart(2, "0");
const lastDay = (year: number, m: number) => new Date(Date.UTC(year, m, 0)).getUTCDate();

/** Columns that are changes, shares of a whole or the year so far. */
const NOT_A_PERIOD = /\b(change|chg|var\.?|variance|growth|yoy|qoq|y\/y|q\/q|increase|decrease|diff\w*|ratio of|composition)\b|[Δ∆]|^\s*%|\b(six|nine)[- ]months?\b|\b[69]m\s?'?\d\d|\bytd\b|year[- ]to[- ]date|half[- ]?year|\b[12]h\s?'?\d\d|\bh[12]\b|cumulative|forecast|guidance|target|outlook|pro[- ]forma/i;

/** Every date the words give, as month and day, and every year. */
function dates(words: string): { days: Set<string>; years: Set<number> } {
  const days = new Set<string>(), years = new Set<number>();
  let text = words;
  const take = (re: RegExp, read: (m: RegExpMatchArray) => void) => { text = text.replace(re, (...m) => { read(m as unknown as RegExpMatchArray); return " "; }); };
  take(/\b(20\d\d)([./-])(0[1-9]|1[0-2])\2([0-3]\d)\b/g, (m) => { years.add(+m[1]); days.add(`${m[3]}-${m[4]}`); });
  take(/\b([0-3]?\d)[./]([01]?\d)[./](20\d\d)\b/g, (m) => { const [a, b] = [+m[1], +m[2]], [d, mo] = b > 12 ? [b, a] : [a, b]; years.add(+m[3]); days.add(b <= 12 && a <= 12 && a !== b ? "?" : `${two(mo)}-${two(d)}`); });
  take(MONTH_DAY, (m) => days.add(`${two(month(m[1]))}-${two(+m[2])}`));
  take(DAY_MONTH, (m) => days.add(`${two(month(m[2]))}-${two(+m[1])}`));
  take(MONTH_YEAR, (m) => { const y = m[2].length === 2 ? 2000 + +m[2] : +m[2]; years.add(y); days.add(`${two(month(m[1]))}-${two(lastDay(y, month(m[1])))}`); });
  for (const m of text.matchAll(/\b(20\d\d)\b/g)) years.add(+m[1]);
  return { days, years };
}

/** "2025/4-6" and "‘25/4-‘26/3": the months a Japanese column covers. */
const MONTH_RANGE = /(?:20|[‘’'])(\d\d)\/(1[0-2]|[1-9])\s?[-–~]\s?(?:(?:20|[‘’'])(\d\d)\/)?(1[0-2]|[1-9])(?!\d|\/)/;
function monthRange(found: RegExpExecArray, year: Year): Period | null {
  const from = 2000 + Number(found[1]), to = found[3] ? 2000 + Number(found[3]) : from, last = Number(found[4]), months = (to - from) * 12 + last - Number(found[2]) + 1;
  const end = `${to}-${two(last)}-${two(lastDay(to, last))}`;
  return (months === 3 || months === 12) && end <= year.filed ? { months, end } : null;
}

export function columnPeriod(words: string, year: Year): Period | null {
  const text = words.replace(/&nbsp;|&#160;/g, " ").slice(0, 300);
  const range = MONTH_RANGE.exec(text);
  if (range) return /forecast|guidance|outlook|change/i.test(text) ? null : monthRange(range, year);
  if (NOT_A_PERIOD.test(text)) return null;
  const nth = /\b(first|second|third|fourth)\b[^\d]{0,20}\bquarter\b[^\d]{0,20}\b(20\d\d)\b|\b(first|second|third|fourth) quarter\b.{0,20}?\b(20\d\d)\b/i.exec(text);
  if (nth && !dates(text).days.size) {
    const q = ["first", "second", "third", "fourth"].indexOf((nth[1] ?? nth[3]).toLowerCase()) + 1, y = Number(nth[2] ?? nth[4]), end = `${y}-${two(3 * q)}-${two(lastDay(y, 3 * q))}`;
    return year.fiscalYearEnd === "1231" && end <= year.filed ? { months: 3, end } : null;
  }
  const quarter = /\b(three[- ]months?|quarter)\b/i.test(text), whole = /\b(year ended|years ended|twelve[- ]months?|full[- ]year|fiscal year|12m)\b/i.test(text);
  if (quarter && whole) return null;
  const { days, years } = dates(text);
  const done = (months: 0 | 3 | 12, y: number, m: number) => {
    const end = `${y}-${two(m)}-${two(lastDay(y, m))}`;
    return end <= year.filed && y > 2015 ? { months, end } : null;
  };
  // Quarter and fiscal-year numbers only say which days they cover when the year is the calendar's.
  const tags = [...text.matchAll(/\b([1-4])\s?q\s?['’]?((?:20)?\d\d)\b|\bq([1-4])\s?['’-]?\s?((?:20)?\d\d)\b|\b((?:20)\d\d)\s?q([1-4])\b|\bfy\s?['’]?((?:20)?\d\d)\b/gi)];
  if (tags.length && !days.size) {
    if (tags.length > 1 || year.fiscalYearEnd !== "1231") return null;
    const m = tags[0], full = (y: string) => (y.length === 2 ? 2000 + +y : +y);
    if (m[7]) return done(12, full(m[7]), 12);
    return done(3, full(m[2] ?? m[4] ?? m[5]), 3 * +(m[1] ?? m[3] ?? m[6]));
  }
  if (days.size > 1 || days.has("?") || years.size > 1) return null;
  const [y] = years, [day] = days;
  if (!y) return null;
  if (day) {
    const [m, d] = day.split("-").map(Number);
    // Some years end on a given weekday, a few days either side of a month's end.
    if (m < 1 || m > 12 || d < 24) return null;
    return done(quarter ? 3 : whole ? 12 : 0, y, m);
  }
  return whole ? done(12, y, Number(year.fiscalYearEnd.slice(0, 2)) || 12) : null;
}
