type Num = number | null;
export type TaxPeriod = { period: string; pretax: Num; tax: Num };
export type TaxRateSource = "history" | "year_to_date" | "trailing_twelve_months" | "statutory_default";
export type TaxRateChoice = { rate: number; source: TaxRateSource; normal_history: boolean; note: string };

export const STATUTORY_TAX_RATE = 0.21;
export const MAX_NORMAL_TAX_RATE = 0.5;
export const MIN_CURRENT_TAX_RATE = 0.1;
const MIN_CURRENT_QUARTERS = 2;

const captured = (row: TaxPeriod): row is { period: string; pretax: number; tax: number } => row.pretax !== null && row.tax !== null;
const percent = (rate: number) => `${(rate * 100).toFixed(1)}%`;
const total = (rows: TaxPeriod[]) => rows.length && rows.every(captured)
  ? { pretax: rows.reduce((n, r) => n + r.pretax!, 0), tax: rows.reduce((n, r) => n + r.tax!, 0) } : null;
const currentRate = (sum: { pretax: number; tax: number } | null) => {
  const rate = sum && sum.pretax > 0 ? sum.tax / sum.pretax : null;
  return rate !== null && rate >= MIN_CURRENT_TAX_RATE && rate <= MAX_NORMAL_TAX_RATE ? rate : null;
};

export function normalTaxRate(input: { annual: TaxPeriod[]; yearToDate: TaxPeriod[]; priorYearToDate: TaxPeriod[] }): TaxRateChoice {
  const years = input.annual.slice(-3).filter(captured);
  const reasons: string[] = [], rates: number[] = [];
  for (const year of years) {
    const rate = year.pretax > 0 ? year.tax / year.pretax : null;
    if (rate === null) reasons.push(`${year.period} has no pretax profit`);
    else if (rate < 0) reasons.push(`${year.period} has a tax credit`);
    else if (rate > MAX_NORMAL_TAX_RATE) reasons.push(`${year.period} is taxed at ${percent(rate)}`);
    else rates.push(rate);
  }
  const mean = rates.length ? rates.reduce((a, b) => a + b, 0) / rates.length : null;
  const distorted = reasons.length > 0;
  if (!distorted && mean !== null && rates.length >= 2) {
    return { rate: mean, source: "history", normal_history: true, note: `mean effective rate of ${years.map((y) => y.period).join(", ")}` };
  }
  const why = distorted ? `annual history is distorted (${reasons.join("; ")})` : rates.length ? "only one fiscal year of tax is captured" : "no annual tax history is captured";
  const ytdSum = total(input.yearToDate);
  const ytd = input.yearToDate.length >= MIN_CURRENT_QUARTERS ? currentRate(ytdSum) : null;
  if (ytd !== null) return { rate: ytd, source: "year_to_date", normal_history: false, note: `current year-to-date effective rate over ${input.yearToDate.length} quarters; ${why}` };
  const last = input.annual.at(-1), prior = total(input.priorYearToDate);
  const ttm = last && captured(last) && ytdSum && prior && input.yearToDate.length === input.priorYearToDate.length
    ? currentRate({ pretax: last.pretax + ytdSum.pretax - prior.pretax, tax: last.tax + ytdSum.tax - prior.tax }) : null;
  if (ttm !== null) return { rate: ttm, source: "trailing_twelve_months", normal_history: false, note: `trailing twelve-month effective rate; ${why}` };
  if (mean !== null && (!distorted || (rates.length >= 2 && mean >= MIN_CURRENT_TAX_RATE))) {
    return { rate: mean, source: "history", normal_history: false, note: `mean effective rate of the ${rates.length} usable fiscal year${rates.length === 1 ? "" : "s"}; ${why} and no current rate is usable` };
  }
  return { rate: STATUTORY_TAX_RATE, source: "statutory_default", normal_history: false, note: `21% statutory default; ${why} and no current rate between ${percent(MIN_CURRENT_TAX_RATE)} and ${percent(MAX_NORMAL_TAX_RATE)} is captured` };
}
