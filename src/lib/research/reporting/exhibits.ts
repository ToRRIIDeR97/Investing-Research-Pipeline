import type { ReportArtifact, ReportDocument } from './report';
import { buildVisual, type BuiltVisual } from './visuals';
import { withheldValuationReason } from '../valuation/contracts';

export const EXHIBIT_STANDARD = 'asset-framework-2.1-adaptive-3';
export const EXHIBIT_STANDARDS: readonly string[] = [EXHIBIT_STANDARD, 'asset-framework-2.1-adaptive-4'];
export const hasCodeExhibits = (standard: unknown) => typeof standard === 'string' && EXHIBIT_STANDARDS.includes(standard);

export type ExhibitKey =
  | 'quarterly_results' | 'history_statistics' | 'operating_margin_trend' | 'segment_economics' | 'cash_conversion'
  | 'capital_allocation' | 'scenario_drivers' | 'scenario_values' | 'valuation_bridge' | 'valuation_matrix'
  | 'sensitivity_grid' | 'stress_cases' | 'operating_measures' | 'segment_profit' | 'capital_raises' | 'share_issuance' | 'bank_sensitivity_grid' | 'company_signals';
export type ExhibitEntry = { key: ExhibitKey; title: string; home: string; fallback: string[] };

export const EXHIBITS: readonly ExhibitEntry[] = [
  { key: 'quarterly_results', title: 'Quarterly results', home: 'history', fallback: ['business'] },
  { key: 'history_statistics', title: 'Historical statistics', home: 'history', fallback: ['business'] },
  { key: 'operating_margin_trend', title: 'Operating margin trend', home: 'history', fallback: ['business'] },
  { key: 'segment_economics', title: 'Segment economics', home: 'business', fallback: ['history'] },
  { key: 'cash_conversion', title: 'Cash conversion', home: 'history', fallback: ['business', 'management'] },
  { key: 'capital_allocation', title: 'Capital allocation', home: 'management', fallback: ['business'] },
  { key: 'scenario_drivers', title: 'Scenario drivers', home: 'forecasts', fallback: ['valuation'] },
  { key: 'scenario_values', title: 'Value per share by scenario', home: 'valuation', fallback: [] },
  { key: 'valuation_bridge', title: 'Valuation bridge, base case', home: 'valuation', fallback: [] },
  { key: 'valuation_matrix', title: 'Valuation matrix', home: 'valuation', fallback: [] },
  { key: 'sensitivity_grid', title: 'Sensitivity to discount rate and terminal growth', home: 'valuation', fallback: ['downside'] },
  { key: 'stress_cases', title: 'Stress cases', home: 'downside', fallback: ['valuation'] },
  { key: 'operating_measures', title: 'Customers, volumes and other operating measures', home: 'business', fallback: ['history'] },
  { key: 'segment_profit', title: 'Segment profit as reported', home: 'business', fallback: ['history'] },
  { key: 'capital_raises', title: 'New capital needed by scenario', home: 'valuation', fallback: ['downside'] },
  { key: 'share_issuance', title: 'New shares and value per share by scenario', home: 'valuation', fallback: ['downside'] },
  { key: 'bank_sensitivity_grid', title: 'Sensitivity to cost of equity and terminal return on tangible equity', home: 'valuation', fallback: ['downside'] },
  { key: 'company_signals', title: 'Company signals and what testing them showed', home: 'monitoring', fallback: ['valuation'] },
];

export type ExhibitColumn = { key: string; label: string; numeric: boolean };
export type ExhibitTable = { columns: ExhibitColumn[]; rows: string[][] };
type Base = { key: ExhibitKey; title: string; caption: string; home: string; table: ExhibitTable; notes: string[];
  /** Shorter wording for the page. `title`, `caption` and `notes` are part of every saved report: `getReportState` rebuilds
   *  the report and compares it with the stored one, so changing them blocks decisions and exports on every earlier run. */
  screen?: { caption?: string; notes?: string[] } };
export type BuiltExhibit = (Base & { kind: 'table' }) | (Base & { kind: 'chart'; chart: BuiltVisual });
export type UnavailableExhibit = { key: ExhibitKey; title: string; home: string; unavailable: string };
export type Exhibit = BuiltExhibit | UnavailableExhibit;

export const isAvailable = (e: Exhibit): e is BuiltExhibit => !('unavailable' in e);

type Kind = 'money' | 'ratio' | 'days' | 'x' | 'shares' | 'per_share' | 'year' | 'text';
const MONEY = new Set(['revenue', 'operating_income', 'fcf_ttm', 'fcf_after_lease_principal_ttm', 'growth_capex_ttm', 'nopat_ttm', 'net_income_ttm', 'invested_capital',
  'cash', 'marketable_securities', 'long_term_debt', 'net_cash', 'buybacks_ttm', 'dividends_ttm', 'sbc_ttm', 'market_cap',
  'change_in_revenue_ttm', 'change_in_nopat_ttm', 'change_in_invested_capital', 'cumulative_operating_income', 'revenue_ttm', 'operating_income_ttm']);
const TEXT = new Set(['period', 'segment', 'metric', 'latest_period', 'case', 'valuation_set', 'definition', 'role', 'class', 'from', 'to']);
function kindOf(column: string): Kind {
  if (TEXT.has(column)) return 'text';
  if (column === 'fiscal_year' || column === 'years' || column === 'n') return 'year';
  if (column === 'value_per_share') return 'per_share';
  if (/^(dso|dpo|dio|ccc)$/.test(column)) return 'days';
  if (column === 'capex_to_da' || column === 'revenue_to_net_ppe') return 'x';
  if (column === 'shares' || column === 'shares_year_ago') return 'shares';
  return MONEY.has(column) ? 'money' : 'ratio';
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
function fixed(value: number, decimals: number, trimZeros = false): string {
  let text = Math.abs(value).toFixed(decimals);
  if (trimZeros && text.includes('.')) text = text.replace(/\.?0+$/, '');
  const [whole, fraction] = text.split('.');
  const zero = /^[0.]*$/.test(text);
  return `${value < 0 && !zero ? '-' : ''}${group(whole)}${fraction ? `.${fraction}` : ''}`;
}
const MISSING = '—';
function formatCell(value: unknown, kind: Kind): string {
  if (value === null || value === undefined || value === '') return MISSING;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string') return kind === 'text' ? readerWords(value) : value;
  if (!finite(value)) return MISSING;
  switch (kind) {
    case 'ratio': return `${fixed(value * 100, 1)}%`;
    case 'money': case 'shares': return fixed(value, 1, true);
    case 'per_share': return fixed(value, 2);
    case 'days': return fixed(value, 0);
    case 'x': return `${fixed(value, 1)}x`;
    case 'year': return String(Math.round(value));
    default: return String(value);
  }
}
const readerWords = (text: string) => /^[a-z][a-z0-9_]*$/.test(text) ? label(text) : text;

const ACRONYMS: Record<string, string> = {
  ttm: 'TTM', yoy: 'YoY', fcf: 'FCF', ocf: 'OCF', roic: 'ROIC', roe: 'ROE', nopat: 'NOPAT', sbc: 'SBC', ev: 'EV', ebit: 'EBIT',
  ebitda: 'EBITDA', eps: 'EPS', gaap: 'GAAP', usd: 'USD', dso: 'DSO', dpo: 'DPO', dio: 'DIO', ccc: 'CCC', nwc: 'NWC', capm: 'CAPM',
  wacc: 'WACC', da: 'D&A', ronic: 'RONIC', ppe: 'PP&E',
};
const LABELS: Record<string, string> = {
  period: 'Quarter', fiscal_year: 'Year', loss_to_earner_operating_income: 'Loss vs profitable segments’ operating income',
  return_to_value: 'Return to value', return: 'Return', value_per_share: 'Value per share',
};
export function label(key: string): string {
  if (LABELS[key]) return LABELS[key];
  const words = key.split(/[_\s]+/).filter(Boolean).map(w => ACRONYMS[w.toLowerCase()] ?? w);
  if (!words.length) return key;
  if (!ACRONYMS[words[0].toLowerCase()] && words[0] !== words[0].toUpperCase()) words[0] = words[0].charAt(0).toUpperCase() + words[0].slice(1);
  return words.join(' ');
}

type Columnar = { columns: string[]; rows: unknown[][] };
function columnar(value: unknown, name: string): Columnar {
  const t = value as Partial<Columnar> | null | undefined;
  if (!t || !Array.isArray(t.columns) || !t.columns.every(c => typeof c === 'string') || !Array.isArray(t.rows) || !t.rows.every(Array.isArray))
    throw new Unavailable(`The stored ${name} table is malformed.`);
  return t as Columnar;
}
class Unavailable extends Error {}

function tableOf(source: Columnar, wanted: string[] | null, options: { last?: number; kinds?: (column: string, row: unknown[]) => Kind } = {}): ExhibitTable {
  const keys = (wanted ?? source.columns).filter(c => source.columns.includes(c));
  const at = keys.map(c => source.columns.indexOf(c));
  const rows = options.last ? source.rows.slice(-options.last) : source.rows;
  return {
    columns: keys.map(key => ({ key, label: label(key), numeric: kindOf(key) !== 'text' })),
    rows: rows.map(row => keys.map((key, i) => formatCell(row[at[i]], options.kinds ? options.kinds(key, row) : kindOf(key)))),
  };
}

const millionsCaption = (currency: unknown) => `${typeof currency === 'string' && currency.trim() ? currency.trim() : 'Reported currency'} millions`;
const priceCurrency = (c: Record<string, any>) => {
  const fromInputs = Array.isArray(c.method_inputs) ? c.method_inputs.find((m: any) => typeof m?.currency === 'string')?.currency : undefined;
  const currency = typeof c.currency === 'string' && c.currency.trim() ? c.currency.trim() : fromInputs;
  return typeof currency === 'string' && currency ? currency : 'the reported currency';
};

function newest(artifacts: ReportArtifact[], type: string): ReportArtifact | undefined {
  let best: ReportArtifact | undefined;
  for (const a of artifacts) if (a?.artifact_type === type && (!best || Number(a.artifact_version) > Number(best.artifact_version))) best = a;
  return best;
}
const contentOf = (artifact: ReportArtifact | undefined, type: string, name: string): Record<string, any> => {
  if (!artifact) throw new Unavailable(`No stored ${name}.`);
  const c = artifact.content_json;
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw new Unavailable(`The stored ${name} is malformed.`);
  return c;
};

type Context = { artifacts: ReportArtifact[]; cutoff?: string; analytics?: ReportArtifact; operating?: ReportArtifact; valuation?: ReportArtifact };
type Own = 'key' | 'title' | 'home';
type Built = Omit<Extract<BuiltExhibit, { kind: 'table' }>, Own> | Omit<Extract<BuiltExhibit, { kind: 'chart' }>, Own>;
const LAST_QUARTERS = 8;

const analytics = (ctx: Context) => contentOf(ctx.analytics, 'financial_analytics', 'financial analytics');
function nonEmpty(table: ExhibitTable, name: string): ExhibitTable {
  if (!table.rows.length || table.columns.length < 2) throw new Unavailable(`The stored ${name} table has no rows.`);
  return table;
}

function quarterlyResults(ctx: Context): Built {
  const c = analytics(ctx);
  const table = nonEmpty(tableOf(columnar(c.quarterly, 'quarterly'),
    ['period', 'revenue', 'revenue_yoy', 'operating_income', 'gross_margin', 'operating_margin', 'fcf_margin'], { last: LAST_QUARTERS }), 'quarterly');
  return { kind: 'table', table, caption: `Last ${table.rows.length} quarters. Revenue and operating income in ${millionsCaption(c.currency)}; growth and margins in percent.`, notes: [],
    screen: { caption: `${millionsCaption(c.currency)}; growth and margins in percent.` } };
}

function historyStatistics(ctx: Context): Built {
  const c = analytics(ctx);
  const source = columnar(c.statistics, 'statistics');
  const metric = source.columns.indexOf('metric');
  if (metric < 0) throw new Unavailable('The stored statistics table has no metric column.');
  const table = nonEmpty(tableOf(source, ['metric', 'median', 'min', 'max', 'latest', 'percentile'], {
    kinds: (column, row) => column === 'metric' ? 'text' : column === 'percentile' ? 'ratio' : kindOf(String(row[metric])),
  }), 'statistics');
  const window = c.window && typeof c.window === 'object' ? c.window : {};
  const span = typeof window.start === 'string' && typeof window.end === 'string' ? ` from ${window.start} to ${window.end}` : '';
  return { kind: 'table', table, caption: `Each measure over the stored history${span}. Amounts in ${millionsCaption(c.currency)}, ratios in percent, days as days.`,
    notes: ['Percentile places the latest value within the measure’s own history.'],
    screen: { caption: `${millionsCaption(c.currency)}; ratios in percent${span}.`, notes: [] } };
}

function operatingMarginTrend(ctx: Context): Built {
  const c = analytics(ctx);
  const source = columnar(c.quarterly, 'quarterly');
  const period = source.columns.indexOf('period'), operating = source.columns.indexOf('operating_margin'), gross = source.columns.indexOf('gross_margin');
  if (period < 0 || operating < 0) throw new Unavailable('The stored quarterly table has no operating margin.');
  const count = (i: number) => i < 0 ? 0 : source.rows.filter(r => finite(r[i])).length;
  if (count(operating) < 2) throw new Unavailable('The operating margin needs at least two stored quarters.');
  const series = [{ key: 'operating_margin', i: operating }, ...(count(gross) >= 2 ? [{ key: 'gross_margin', i: gross }] : [])];
  const labels = series.map(s => label(s.key));
  const points = source.rows.map(r => ({ key: String(r[period]), period: String(r[period]),
    values: series.map(s => finite(r[s.i]) ? Number(((r[s.i] as number) * 100).toFixed(4)) : null),
    exact: series.map(s => formatCell(r[s.i], 'ratio')) }));
  const chart: BuiltVisual = { display: 'lines', category: 'Quarter', labels, columns: labels, unit: '%', points, notes: [] };
  const table: ExhibitTable = { columns: [{ key: 'period', label: 'Quarter', numeric: false }, ...series.map(s => ({ key: s.key, label: label(s.key), numeric: true }))],
    rows: points.map(p => [p.period, ...p.exact]) };
  return { kind: 'chart', chart, table, caption: `Quarterly margins in percent, ${points[0].period} to ${points.at(-1)!.period}.`, notes: [],
    screen: { caption: 'In percent.' } };
}

function segmentEconomics(ctx: Context): Built {
  const c = analytics(ctx);
  const segments = c.segments && typeof c.segments === 'object' ? c.segments : {};
  const table = nonEmpty(tableOf(columnar(segments.annual, 'segment'),
    ['fiscal_year', 'segment', 'revenue', 'operating_income', 'operating_margin', 'loss_to_earner_operating_income']), 'segment');
  return { kind: 'table', table, caption: `Annual results by reported segment. Amounts in ${millionsCaption(c.currency)}; margins in percent.`, notes: [],
    screen: { caption: `${millionsCaption(c.currency)}; margins in percent.` } };
}

function cashConversion(ctx: Context): Built {
  const c = analytics(ctx);
  const cash = c.cash_conversion && typeof c.cash_conversion === 'object' ? c.cash_conversion : {};
  const table = nonEmpty(tableOf(columnar(cash.quarterly, 'cash conversion'),
    ['period', 'fcf_ttm', 'fcf_to_net_income', 'ocf_to_net_income', 'capex_to_da', 'nopat_ttm', 'invested_capital', 'roic'], { last: LAST_QUARTERS }), 'cash conversion');
  return { kind: 'table', table, caption: `Last ${table.rows.length} quarters, trailing twelve months. Amounts in ${millionsCaption(c.currency)}; ratios in percent, capex to D&A as a multiple.`, notes: [],
    screen: { caption: `Trailing twelve months. ${millionsCaption(c.currency)}; ratios in percent, capex to D&A as a multiple.` } };
}

function capitalAllocation(ctx: Context): Built {
  const c = analytics(ctx);
  const capital = c.capital_allocation && typeof c.capital_allocation === 'object' ? c.capital_allocation : {};
  const table = nonEmpty(tableOf(columnar(capital.quarterly, 'capital allocation'),
    ['period', 'net_cash', 'shares', 'shares_yoy', 'buybacks_ttm', 'dividends_ttm', 'sbc_ttm', 'buybacks_to_fcf', 'fcf_yield'], { last: LAST_QUARTERS }), 'capital allocation');
  return { kind: 'table', table, caption: `Last ${table.rows.length} quarters. Amounts in ${millionsCaption(c.currency)}, shares in millions; ratios and yields in percent.`, notes: [],
    screen: { caption: `${millionsCaption(c.currency)}, shares in millions; ratios in percent.` } };
}

const SCENARIOS = ['bear', 'base', 'bull'] as const;
const SCENARIO_LABELS = ['Bear', 'Base', 'Bull'];
function scenarioDrivers(ctx: Context): Built {
  const c = contentOf(ctx.operating, 'operating_scenario_set', 'operating scenarios');
  const scenarios: any[] = Array.isArray(c.scenarios) ? c.scenarios : [];
  const byCase = SCENARIOS.map(t => {
    const drivers = scenarios.find(s => s?.scenario_type === t)?.yearly_drivers;
    return new Map<number, any>((Array.isArray(drivers) ? drivers : []).filter(d => Number.isInteger(d?.fiscal_year)).map(d => [d.fiscal_year, d]));
  });
  const years = [...new Set(byCase.flatMap(m => [...m.keys()]))].sort((a, b) => a - b);
  if (!years.length) throw new Unavailable('The stored operating scenarios have no yearly drivers.');
  const metrics = ['revenue_growth', 'operating_margin'];
  const columns: ExhibitColumn[] = [{ key: 'fiscal_year', label: 'Year', numeric: false },
    ...metrics.flatMap(m => SCENARIOS.map((t, i) => ({ key: `${t}_${m}`, label: `${SCENARIO_LABELS[i]} ${label(m).toLowerCase()}`, numeric: true })))];
  const rows = years.map(y => [`FY${y}`, ...metrics.flatMap(m => byCase.map(map => formatCell(map.get(y)?.[m], 'ratio')))]);
  return { kind: 'table', table: { columns, rows }, caption: 'Forecast revenue growth and operating margin by year for each operating case, in percent.', notes: [],
    screen: { caption: 'Forecast, in percent.' } };
}

function valuationSet(ctx: Context): Record<string, any> {
  const c = contentOf(ctx.valuation, 'valuation_scenario_set', 'valuation');
  const withheld = withheldValuationReason(c);
  if (withheld) throw new Unavailable(withheld);
  return c;
}
export function readerReason(message: unknown, fallback = 'The stored valuation inputs are incomplete.'): string {
  const text = typeof message === 'string' ? message.trim().replace(/\s+/g, ' ') : '';
  if (!text || text.length > 200 || !/^[A-Z][A-Za-z0-9 ,.;:'’()%$&-]*$/.test(text) || /[_{}[\]"]/.test(text)) return fallback;
  return /[.!?]$/.test(text) ? text : `${text}.`;
}
function visual(spec: Parameters<typeof buildVisual>[0], ctx: Context): BuiltVisual {
  try { return buildVisual(spec, ctx.artifacts, ctx.cutoff); }
  catch (error) { throw new Unavailable(readerReason(error instanceof Error ? error.message : '')); }
}

function scenarioValues(ctx: Context): Built {
  const c = valuationSet(ctx);
  const chart = visual({ kind: 'scenarios', title: 'Value per share by scenario', caption: '', artifact_id: ctx.valuation!.id, metric: 'value_per_share', unit: '' }, ctx);
  if (chart.points.length < 2) throw new Unavailable('The scenario chart needs at least two scenarios.');
  const table: ExhibitTable = { columns: [{ key: 'scenario', label: 'Scenario', numeric: false }, { key: 'value_per_share', label: 'Value per share today', numeric: true }],
    rows: chart.points.map(p => [p.period, formatCell(p.values[0], 'per_share')]) };
  return { kind: 'chart', chart, table, caption: `Value per share today in ${chart.unit.replace(/ per share$/, '') || priceCurrency(c)}, recalculated from the stored valuation inputs.`, notes: chart.notes,
    screen: { caption: `Value per share today in ${chart.unit.replace(/ per share$/, '') || priceCurrency(c)}.` } };
}

function valuationBridge(ctx: Context): Built {
  valuationSet(ctx);
  const chart = visual({ kind: 'valuation_bridge', title: 'Valuation bridge', caption: '', artifact_id: ctx.valuation!.id, scenario: 'base' }, ctx);
  if (chart.points.length < 2) throw new Unavailable('The valuation bridge needs at least two steps.');
  const table: ExhibitTable = { columns: [{ key: 'step', label: 'Step', numeric: false }, { key: 'value', label: 'Value', numeric: true }],
    rows: chart.points.map(p => [p.period, formatCell(p.values[0], 'money')]) };
  return { kind: 'chart', chart, table, caption: `From discounted cash flows to equity value, base case, in ${chart.unit}.`, notes: chart.notes,
    screen: { caption: `Base case, ${chart.unit}.` } };
}

function valuationMatrix(ctx: Context): Built {
  const c = valuationSet(ctx);
  const table = nonEmpty(tableOf(columnar(c.valuation_matrix, 'valuation matrix'),
    ['case', 'valuation_set', 'discount_rate', 'terminal_growth', 'ronic', 'value_per_share', 'return_to_value']), 'valuation matrix');
  return { kind: 'table', table, caption: `Value per share today in ${priceCurrency(c)} for each operating case under each valuation set; rates and returns in percent.`,
    notes: ['Return to value compares each value with the stored market price.'],
    screen: { caption: `Value per share today in ${priceCurrency(c)}; rates and returns in percent.`, notes: [] } };
}

function sensitivityGrid(ctx: Context): Built {
  const c = valuationSet(ctx);
  const source = columnar(c.sensitivity_grid, 'sensitivity grid');
  const [r, g, v] = ['discount_rate', 'terminal_growth', 'value_per_share'].map(k => source.columns.indexOf(k));
  if (r < 0 || g < 0 || v < 0) throw new Unavailable('The stored sensitivity grid lacks its rate, growth or value column.');
  const cells = source.rows.filter(row => finite(row[r]) && finite(row[g]));
  const rates = [...new Set(cells.map(row => row[r] as number))].sort((a, b) => a - b);
  const growths = [...new Set(cells.map(row => row[g] as number))].sort((a, b) => a - b);
  if (rates.length < 2 || growths.length < 2) throw new Unavailable('The sensitivity grid needs at least two discount rates and two growth rates.');
  const value = (rate: number, growth: number) => cells.find(row => row[r] === rate && row[g] === growth)?.[v];
  const table: ExhibitTable = {
    columns: [{ key: 'discount_rate', label: 'Discount rate', numeric: true },
      ...growths.map(growth => ({ key: `terminal_growth_${growth}`, label: `Terminal growth ${formatCell(growth, 'ratio')}`, numeric: true }))],
    rows: rates.map(rate => [formatCell(rate, 'ratio'), ...growths.map(growth => formatCell(value(rate, growth), 'per_share'))]),
  };
  const scenario = typeof (source as any).case === 'string' ? `${label((source as any).case).toLowerCase()} case` : 'base case';
  return { kind: 'table', table, caption: `Value per share today in ${priceCurrency(c)}, ${scenario}, by discount rate (rows) and terminal growth (columns).`,
    notes: ['A dash marks a combination where terminal growth is not below the discount rate, which has no value.'],
    screen: { notes: ['— no value: growth is not below the discount rate.'] } };
}

function stressCases(ctx: Context): Built {
  const c = valuationSet(ctx);
  const cases: any[] = Array.isArray(c.stress_cases) ? c.stress_cases.filter((s: unknown) => s && typeof s === 'object') : [];
  if (!cases.length) throw new Unavailable('No stored stress cases.');
  const keys = ['case', 'value_per_share', 'return', 'definition'];
  const table: ExhibitTable = { columns: keys.map(key => ({ key, label: label(key), numeric: kindOf(key) !== 'text' })),
    rows: cases.map(s => keys.map(key => formatCell(s[key], kindOf(key)))) };
  return { kind: 'table', table, caption: `Value per share today in ${priceCurrency(c)} under severe assumptions; return against the stored market price, in percent.`, notes: [],
    screen: { caption: `Value per share today in ${priceCurrency(c)}, severe case; return in percent.` } };
}

function reportedMeasures(group: 'operating' | 'segment_profit') {
  return (ctx: Context): Built => {
    const c = contentOf(newest(ctx.artifacts, 'reported_measures'), 'reported_measures', 'reported measures');
    const rows: any[] = Array.isArray(c.measures) ? c.measures.filter((m: any) => m?.group === group && typeof m.statement === 'string') : [];
    if (!rows.length) throw new Unavailable('No stored figures of this kind.');
    return { kind: 'table', table: { columns: [{ key: 'period_end', label: 'Period end', numeric: false }, { key: 'statement', label: 'What the source reports', numeric: false }],
      rows: rows.map(m => [formatCell(m.period_end, 'text'), m.statement]) }, caption: 'Figures as stated in the sources read for this research, newest first.', notes: [],
    screen: { caption: 'As stated in the sources.' } };
  };
}

function capitalRaises(ctx: Context): Built {
  const c = valuationSet(ctx);
  const raises = c.capital_raises && typeof c.capital_raises === 'object' ? c.capital_raises : {};
  const byCase = SCENARIOS.map(t => new Map<number, unknown>((Array.isArray(raises[t]) ? raises[t] : []).filter((r: any) => Number.isInteger(r?.fiscal_year)).map((r: any) => [r.fiscal_year, r.amount])));
  const years = [...new Set(byCase.flatMap(m => [...m.keys()]))].sort((a, b) => a - b);
  if (!years.length) throw new Unavailable('The valuation needs no new capital, or stores none.');
  return { kind: 'table', table: { columns: [{ key: 'fiscal_year', label: 'Year', numeric: false }, ...SCENARIOS.map((t, i) => ({ key: t, label: SCENARIO_LABELS[i], numeric: true }))],
    rows: years.map(y => [`FY${y}`, ...byCase.map(m => formatCell(m.get(y), 'money'))]) },
    caption: `New common equity the forecast needs in each case, in ${priceCurrency(c)} millions.`, notes: ['A dash means no new capital that year.'],
    screen: { caption: `${priceCurrency(c)} millions.`, notes: ['— none that year.'] } };
}

function shareIssuance(ctx: Context): Built {
  const c = valuationSet(ctx);
  const cases = SCENARIOS.map(t => c.share_issuance?.[t]).map(s => s && typeof s === 'object' && Array.isArray(s.issues) ? s : null);
  if (!cases.some(Boolean)) throw new Unavailable('The valuation needs no new shares, or stores none.');
  const rows: [string, Kind, (s: any) => unknown][] = [
    ['Shares today (millions)', 'shares', s => s.shares_today],
    ['New shares sold (millions)', 'shares', s => s.shares_end - s.shares_today],
    ['Shares after the last sale (millions)', 'shares', s => s.shares_end],
    ['Share of the company a holder of today keeps', 'ratio', s => s.stake_kept],
    ['Value per share, shares sold at what they are worth', 'per_share', s => s.value_per_share?.at_value],
    ['Value per share, shares sold 20% below that', 'per_share', s => s.value_per_share?.at_20pct_below_value],
    ["Value per share, shares sold at today's market price", 'per_share', s => s.value_per_share?.at_market_price],
    ['Value per share, no new shares and slower growth', 'per_share', s => s.value_per_share?.no_new_shares],
  ];
  return { kind: 'table', table: { columns: [{ key: 'item', label: 'Item', numeric: false }, ...SCENARIOS.map((t, i) => ({ key: t, label: SCENARIO_LABELS[i], numeric: true }))],
    rows: rows.map(([name, kind, read]) => [name, ...cases.map(s => formatCell(s ? read(s) : null, kind))]) },
    caption: `Shares sold to raise the capital in the table above, and value per share today in ${priceCurrency(c)}.`,
    notes: ['The main value per share assumes new shares are sold at what they are worth in that year.', 'A dash means the case needs no new shares, or the figure cannot be computed.'],
    screen: { caption: `Value per share today in ${priceCurrency(c)}.`, notes: ['Main value assumes new shares sell at fair value.', '— no new shares, or not computable.'] } };
}

function bankSensitivityGrid(ctx: Context): Built {
  const c = valuationSet(ctx);
  const source = columnar(c.sensitivity_grid, 'sensitivity grid');
  const [r, g, v] = ['cost_of_equity', 'terminal_rote', 'value_per_share'].map(k => source.columns.indexOf(k));
  if (r < 0 || g < 0 || v < 0) throw new Unavailable('This valuation has no cost of equity and terminal return grid.');
  const cells = source.rows.filter(row => finite(row[r]) && finite(row[g]));
  const rates = [...new Set(cells.map(row => row[r] as number))].sort((a, b) => a - b);
  const returns = [...new Set(cells.map(row => row[g] as number))].sort((a, b) => a - b);
  if (rates.length < 2 || returns.length < 2) throw new Unavailable('The sensitivity grid needs at least two rates and two returns.');
  return { kind: 'table', table: { columns: [{ key: 'cost_of_equity', label: 'Cost of equity', numeric: true },
    ...returns.map(x => ({ key: `terminal_rote_${x}`, label: `Terminal return ${formatCell(x, 'ratio')}`, numeric: true }))],
    rows: rates.map(rate => [formatCell(rate, 'ratio'), ...returns.map(x => formatCell(cells.find(row => row[r] === rate && row[g] === x)?.[v], 'per_share'))]) },
    caption: `Value per share today in ${priceCurrency(c)}, base case, by cost of equity (rows) and terminal return on tangible equity (columns).`, notes: [] };
}

const VERDICT_WORDS: Record<string, string> = { supported: 'Held', contradicted: 'Went the other way', no_clear_link: 'No clear link', too_few_to_judge: 'Too few to judge', not_tested: 'Not tested' };
const STATE_WORDS: Record<string, string> = { on: 'On', off: 'Off', unknown: 'Unknown' };
function companySignals(ctx: Context): Built {
  const c = contentOf(newest(ctx.artifacts, 'signal_results'), 'signal_results', 'company signals');
  const signals: any[] = Array.isArray(c.signals) ? c.signals.filter((s: any) => s && typeof s === 'object') : [];
  if (!signals.length) throw new Unavailable('No company signals were tested.');
  const test = (t: any) => `${VERDICT_WORDS[t?.verdict] ?? MISSING}${t?.tested > 0 ? ` (${t.hits} of ${t.tested})` : ''}`;
  const keys = [['signal', 'Signal'], ['rule', 'When it is on'], ['now', 'Now'], ['occurrences', 'Times seen'], ['own_results', 'Company results after'], ['shares', 'Shares against sector after']];
  return { kind: 'table', table: { columns: keys.map(([key, title]) => ({ key, label: title, numeric: key === 'occurrences' })),
    rows: signals.map(s => [String(s.name ?? ''), String(s.rule ?? ''), STATE_WORDS[s.state] ?? MISSING, formatCell(s.occurrences, 'year'), test(s.own_results), test(s.shares)]) },
    caption: `Signals tied to this company${typeof c.window?.start === 'string' ? `, checked from ${c.window.start} to ${c.window.end}` : ''}, using only what was public at the time.`,
    notes: Array.isArray(c.limitations) ? c.limitations.filter((n: unknown) => typeof n === 'string').slice(0, 6) : [],
    screen: { caption: `Public information only${typeof c.window?.start === 'string' ? `, checked from ${c.window.start} to ${c.window.end}` : ''}.` } };
}

const BUILDERS: Record<ExhibitKey, (ctx: Context) => Built> = {
  quarterly_results: quarterlyResults, history_statistics: historyStatistics, operating_margin_trend: operatingMarginTrend,
  segment_economics: segmentEconomics, cash_conversion: cashConversion, capital_allocation: capitalAllocation,
  scenario_drivers: scenarioDrivers, scenario_values: scenarioValues, valuation_bridge: valuationBridge,
  valuation_matrix: valuationMatrix, sensitivity_grid: sensitivityGrid, stress_cases: stressCases,
  operating_measures: reportedMeasures('operating'), segment_profit: reportedMeasures('segment_profit'),
  capital_raises: capitalRaises, share_issuance: shareIssuance, bank_sensitivity_grid: bankSensitivityGrid, company_signals: companySignals,
};

export function buildExhibits(artifacts: ReportArtifact[], options: { cutoff?: string } = {}): Exhibit[] {
  const list = Array.isArray(artifacts) ? artifacts : [];
  const ctx: Context = { artifacts: list, cutoff: options.cutoff, analytics: newest(list, 'financial_analytics'),
    operating: newest(list, 'operating_scenario_set'), valuation: newest(list, 'valuation_scenario_set') };
  return EXHIBITS.map(({ key, title, home }) => {
    try {
      return { key, title, home, ...BUILDERS[key](ctx) } as BuiltExhibit;
    } catch (error) {
      const unavailable = error instanceof Unavailable ? error.message : 'The stored data could not be read for this exhibit.';
      return { key, title, home, unavailable };
    }
  });
}

export function placeExhibits(sections: { id: string; coverage: string[] }[], exhibits: Exhibit[]): Record<string, string[]> {
  const placed: Record<string, string[]> = Object.fromEntries(sections.map(s => [s.id, [] as string[]]));
  const body = sections.filter(s => !(Array.isArray(s.coverage) && s.coverage.includes('conclusion')));
  const entries = new Map(EXHIBITS.map(e => [e.key as string, e]));
  const seen = new Set<string>();
  for (const exhibit of exhibits) {
    if (!isAvailable(exhibit) || seen.has(exhibit.key)) continue;
    const entry = entries.get(exhibit.key);
    const areas = [exhibit.home, ...(entry?.fallback ?? [])];
    for (const area of areas) {
      const section = body.find(s => Array.isArray(s.coverage) && s.coverage.includes(area));
      if (section) { placed[section.id].push(exhibit.key); seen.add(exhibit.key); break; }
    }
  }
  return placed;
}

/** The exhibits as the page shows them, with their shorter wording. */
export function chapterExhibits(document: ReportDocument, sectionId: string): BuiltExhibit[] {
  if (!hasCodeExhibits(document?.standard_version)) return [];
  const section = (document.sections ?? []).find(s => s.id === sectionId);
  const keys = (section as { exhibits?: unknown } | undefined)?.exhibits;
  if (!Array.isArray(keys) || !keys.length) return [];
  const built = new Map(buildExhibits(document.artifacts ?? [], { cutoff: document.cutoff }).filter(isAvailable).map(e => [e.key as string, e]));
  const seen = new Set<string>();
  return keys.flatMap(key => {
    if (typeof key !== 'string' || seen.has(key)) return [];
    seen.add(key);
    const exhibit = built.get(key);
    return exhibit ? [{ ...exhibit, ...exhibit.screen }] : [];
  });
}
