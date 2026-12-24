// Metric engine. Amounts are US$ millions, outflows negative. Modes: a = annual, q = quarterly, l = last 12 months.
const N = v => v == null ? NaN : v;
const lagOf = m => m === 'a' ? 1 : 4;
const KIND = {};
for (const t in FIN) { KIND[t] = { ps: 'f', ss: 'f', pc: 'f', sc: 'f' }; for (const s of Object.values(FIN[t].rows)) for (const [k, , , kind] of s) KIND[t][k] = kind; }
const cache = {};
/** The raw series for a filed line in a mode; the last-12-months mode sums flows over four quarters. */
function line(t, m, k) {
  const id = t + m + k; if (cache[id]) return cache[id];
  const d = FIN[t];
  if (m === 'a') return cache[id] = d.a[k] || [];
  const q = d.q[k] || [];
  if (m === 'q' || !['f', 'p'].includes(KIND[t][k])) return cache[id] = q;
  return cache[id] = q.map((_, i) => { const w = q.slice(i - 3, i + 1); return i < 3 || w.some(v => v == null) ? null : w.reduce((a, b) => a + b, 0); });
}
const periods = (t, m) => m === 'a' ? FIN[t].A : FIN[t].Q;
const periodLabel = (t, m, p) => { if (m === 'a') return p; const [y, n] = p.split('-'); return `Q${n} ${y.slice(2)}`; };
function priceAt(t, m, p) {
  if (!p) return NaN;
  const d = FIN[t]; let [y, n] = p.split('-').map(Number);
  if (m === 'a') return N(d.px[`${y}-${String(d.fye).padStart(2, '0')}`]);
  let mo = n * 3; if (d.fye === 9) { mo -= 3; if (!mo) { mo = 12; y--; } }
  return N(d.px[`${y}-${String(mo).padStart(2, '0')}`]);
}
/** What a formula sees at one period: g = this period, T = last 12 months, A = average balance, z = g with blanks as zero. */
function at(t, m, i, price) {
  const L = lagOf(m), g = k => N(line(t, m, k)[i]);
  const T = m === 'q' ? k => N(line(t, 'l', k)[i]) : g, A = f => (f(g) + f(k => N(line(t, m, k)[i - L]))) / 2;
  return { g, T, A, z: k => line(t, m, k)[i] ?? 0, p: price ?? priceAt(t, m, periods(t, m)[i]), back: n => at(t, m, i - L * n), ok: i >= 0 };
}
const z0 = v => Number.isNaN(v) ? 0 : v;
const debt = g => z0(g('ltd')) + z0(g('std')) + z0(g('cp')), liquid = g => g('cash') + z0(g('sti')) + z0(g('lti')), netDebt = g => debt(g) - liquid(g);
const ebitda = f => f('oi') + f('da'), fcf = f => f('ocf') + f('capex'), paid = f => -(z0(f('div')) + z0(f('bb')));
const capital = g => debt(g) + g('eq'), nopat = f => f('oi') * (1 - f('tax') / f('pt'));
const mcap = x => x.p * x.g('so'), ev = x => mcap(x) + netDebt(x.g), pos = (a, b) => b > 0 ? a / b : NaN;
const tbv = g => g('eq') - g('gw') - g('int'), costs = f => f('rd') + f('sm') + f('cor') + f('ga');
const growth = (f, n) => x => { const b = x.back(n); const a = f(x), c = b.ok ? f(b) : NaN; return c > 0 && a > 0 ? (a / c) ** (1 / n) - 1 : NaN; };
const days = (a, b) => x => x.g(a) / x.T(b) * 365;
function piotroski(x) {
  const b = x.back(1); if (!b.ok) return NaN;
  const roa = y => y.T('ni') / y.g('ta'), cr = y => y.g('ca') / y.g('cl'), gm = y => y.T('gp') / y.T('rev'), to = y => y.T('rev') / y.g('ta');
  if ([roa(x), roa(b), cr(b), gm(b), to(b), x.T('ocf')].some(Number.isNaN)) return NaN;
  return [roa(x) > 0, x.T('ocf') > 0, roa(x) > roa(b), x.T('ocf') > x.T('ni'), debt(x.g) / x.g('ta') < debt(b.g) / b.g('ta'), cr(x) > cr(b), x.g('so') <= b.g('so'), gm(x) > gm(b), to(x) > to(b)].filter(Boolean).length;
}
// [name, unit, formula function, plain formula, direction: 1 higher is better, -1 lower is better, 0 neutral]
const growthSet = list => [[1, 'Growth on last year'], [3, 'Growth a year, over 3 years'], [5, 'Growth a year, over 5 years'], [10, 'Growth a year, over 10 years']].map(([n, g]) =>
  [g, list.map(([name, f, up = 1]) => [`${name}${n > 1 ? `, ${n}-year` : ''} growth`, '%', growth(f, n), n > 1 ? `Compound yearly change over ${n} years` : 'Change on the same period a year earlier', up])]);
const share = (name, k, up = 0, den = 'rev', what = 'revenue') => [name, '%', x => Math.abs(x.g(k)) / x.g(den), `${name.replace(/ share of.*/, '')} ÷ ${what}`, up];
const CATALOGUE = {
  AAPL: [
    ['Valuation', [
      ['Market value', '$', mcap, 'Share price × shares outstanding', 0], ['Enterprise value', '$', ev, 'Market value + debt − cash and investments', 0],
      ['Price to earnings', '×', x => pos(x.p, x.T('eps')), 'Share price ÷ diluted earnings per share, last 12 months', 0], ['Price to sales', '×', x => pos(mcap(x), x.T('rev')), 'Market value ÷ revenue, last 12 months', 0],
      ['Price to free cash flow', '×', x => pos(mcap(x), fcf(x.T)), 'Market value ÷ free cash flow', 0], ['Price to operating cash flow', '×', x => pos(mcap(x), x.T('ocf')), 'Market value ÷ cash from operations', 0], ['Price to book', '×', x => pos(mcap(x), x.g('eq')), "Market value ÷ shareholders' equity", 0],
      ['EV to EBITDA', '×', x => pos(ev(x), ebitda(x.T)), 'Enterprise value ÷ EBITDA', 0], ['EV to operating income', '×', x => pos(ev(x), x.T('oi')), 'Enterprise value ÷ operating income', 0], ['EV to sales', '×', x => pos(ev(x), x.T('rev')), 'Enterprise value ÷ revenue', 0], ['EV to free cash flow', '×', x => pos(ev(x), fcf(x.T)), 'Enterprise value ÷ free cash flow', 0],
      ['Price to earnings growth', '×2', x => pos(pos(x.p, x.T('eps')), growth(y => y.T('eps'), 3)(x) * 100), 'Price to earnings ÷ yearly earnings growth over 3 years', 0],
      ['Earnings yield', '%', x => x.T('eps') / x.p, 'Earnings per share ÷ share price', 0], ['Free cash flow yield', '%', x => fcf(x.T) / mcap(x), 'Free cash flow ÷ market value', 0]]],
    ['Profitability', [
      ['Gross margin', '%', x => x.g('gp') / x.g('rev'), 'Gross profit ÷ revenue', 1], ['Products gross margin', '%', x => 1 - x.g('pc') / x.g('ps'), '(Product sales − cost of products) ÷ product sales', 1], ['Services gross margin', '%', x => 1 - x.g('sc') / x.g('ss'), '(Services sales − cost of services) ÷ services sales', 1],
      ['EBITDA margin', '%', x => ebitda(x.g) / x.g('rev'), '(Operating income + depreciation) ÷ revenue', 1], ['Operating margin', '%', x => x.g('oi') / x.g('rev'), 'Operating income ÷ revenue', 1], ['Pre-tax margin', '%', x => x.g('pt') / x.g('rev'), 'Income before tax ÷ revenue', 1], ['Net margin', '%', x => x.g('ni') / x.g('rev'), 'Net income ÷ revenue', 1],
      ['Operating cash flow margin', '%', x => x.g('ocf') / x.g('rev'), 'Cash from operations ÷ revenue', 1], ['Free cash flow margin', '%', x => fcf(x.g) / x.g('rev'), '(Cash from operations − capital spending) ÷ revenue', 1],
      ['Incremental operating margin', '%', x => { const b = x.back(1); return b.ok ? pos(x.T('oi') - b.T('oi'), x.T('rev') - b.T('rev')) : NaN; }, 'Extra operating income ÷ extra revenue, on last year', 1],
      share('R&D share of revenue', 'rd'), share('SG&A share of revenue', 'sga', -1), share('Operating expenses share of revenue', 'opex', -1), ['Effective tax rate', '%', x => x.g('tax') / x.g('pt'), 'Income tax ÷ income before tax', 0], ['Cash tax rate', '%', x => x.T('txp') / x.T('pt'), 'Income tax paid ÷ income before tax, last 12 months', 0]]],
    ['Returns on capital', [
      ['Return on equity', '%', x => pos(x.T('ni'), x.A(g => g('eq'))), "Net income ÷ average shareholders' equity", 1], ['Return on assets', '%', x => x.T('ni') / x.A(g => g('ta')), 'Net income ÷ average total assets', 1], ['Return on invested capital', '%', x => pos(nopat(x.T), x.A(capital)), 'After-tax operating income ÷ average debt and equity', 1],
      ['Return on capital employed', '%', x => x.T('oi') / x.A(g => g('ta') - g('cl')), 'Operating income ÷ average (assets − current liabilities)', 1], ['Cash return on invested capital', '%', x => pos(fcf(x.T), x.A(capital)), 'Free cash flow ÷ average debt and equity', 1], ['Reinvestment rate', '%', x => (x.T('rd') - x.T('capex')) / x.T('rev'), '(R&D + capital spending) ÷ revenue', 0]]],
    ['Financial strength', [
      ['Current ratio', '×2', x => x.g('ca') / x.g('cl'), 'Current assets ÷ current liabilities', 1], ['Quick ratio', '×2', x => (x.g('cash') + x.z('sti') + x.g('ar')) / x.g('cl'), '(Cash + short-term investments + receivables) ÷ current liabilities', 1], ['Cash ratio', '×2', x => (x.g('cash') + x.z('sti')) / x.g('cl'), '(Cash + short-term investments) ÷ current liabilities', 1],
      ['Working capital', '$', x => x.g('ca') - x.g('cl'), 'Current assets − current liabilities', 1], ['Total debt', '$', x => debt(x.g), 'Long-term debt + debt due within a year + commercial paper', -1], ['Cash and investments', '$', x => liquid(x.g), 'Cash + short-term + long-term investments', 1], ['Net debt', '$', x => netDebt(x.g), 'Total debt − cash and investments; below zero means net cash', -1],
      ['Debt to equity', '×2', x => pos(debt(x.g), x.g('eq')), "Total debt ÷ shareholders' equity", -1], ['Debt to assets', '%', x => debt(x.g) / x.g('ta'), 'Total debt ÷ total assets', -1], ['Debt to EBITDA', '×2', x => pos(debt(x.g), ebitda(x.T)), 'Total debt ÷ EBITDA', -1], ['Net debt to EBITDA', '×2', x => pos(netDebt(x.g), ebitda(x.T)), 'Net debt ÷ EBITDA; below zero means net cash', -1],
      ['Free cash flow to debt', '%', x => pos(fcf(x.T), debt(x.g)), 'Free cash flow ÷ total debt', 1], ['Interest coverage', '×', x => pos(x.T('oi'), x.T('ie')), 'Operating income ÷ interest expense. Apple stopped reporting interest expense after 2023', 1], ['Liabilities to assets', '%', x => x.g('tl') / x.g('ta'), 'Total liabilities ÷ total assets', -1],
      ['Altman Z-score', '×2', x => (1.2 * (x.g('ca') - x.g('cl')) + 1.4 * x.g('re') + 3.3 * x.T('oi') + x.T('rev')) / x.g('ta') + .6 * mcap(x) / x.g('tl'), 'Bankruptcy risk score; above 3 is considered safe', 1], ['Piotroski score', '9', piotroski, 'Nine yes-or-no tests of profit, debt and efficiency', 1]]],
    ['Efficiency', [
      ['Days to collect from customers', 'd', days('ar', 'rev'), 'Receivables ÷ revenue × 365', -1], ['Days of inventory', 'd', days('inv', 'cogs'), 'Inventories ÷ cost of sales × 365', -1], ['Days to pay suppliers', 'd', days('ap', 'cogs'), 'Payables ÷ cost of sales × 365', 0], ['Cash conversion cycle', 'd', x => days('ar', 'rev')(x) + days('inv', 'cogs')(x) - days('ap', 'cogs')(x), 'Days to collect + days of inventory − days to pay', -1],
      ['Asset turnover', '×2', x => x.T('rev') / x.A(g => g('ta')), 'Revenue ÷ average total assets', 1], ['Property turnover', '×', x => x.T('rev') / x.A(g => g('ppe')), 'Revenue ÷ average property and equipment', 1], ['Inventory turnover', '×', x => x.T('cogs') / x.A(g => g('inv')), 'Cost of sales ÷ average inventories', 1], ['Receivables turnover', '×', x => x.T('rev') / x.A(g => g('ar')), 'Revenue ÷ average receivables', 1]]],
    ['Cash flow quality', [
      ['Free cash flow', '$', x => fcf(x.g), 'Cash from operations − capital spending', 1], ['Free cash flow after stock pay', '$', x => fcf(x.g) - x.g('sbc'), 'Free cash flow − stock-based pay', 1], ['Free cash flow to net income', '%', x => pos(fcf(x.T), x.T('ni')), 'Free cash flow ÷ net income, last 12 months', 1], ['Operating cash flow to net income', '%', x => pos(x.T('ocf'), x.T('ni')), 'Cash from operations ÷ net income', 1],
      share('Capital spending share of revenue', 'capex'), ['Capital spending to depreciation', '%', x => -x.T('capex') / x.T('da'), 'Capital spending ÷ depreciation; above 100% means the asset base is growing', 0], ['Capital spending to operating cash flow', '%', x => -x.T('capex') / x.T('ocf'), 'Capital spending ÷ cash from operations', -1], share('Stock pay share of revenue', 'sbc', -1), ['Accruals', '%', x => (x.T('ni') - x.T('ocf')) / x.A(g => g('ta')), '(Net income − cash from operations) ÷ average assets; high means profit is running ahead of cash', -1]]],
    ['Returned to shareholders', [
      ['Dividends and buybacks', '$', x => paid(x.g), 'Dividends paid + share buybacks', 1], ['Dividend yield', '%', x => -x.T('div') / mcap(x), 'Dividends paid ÷ market value', 1], ['Buyback yield', '%', x => -x.T('bb') / mcap(x), 'Share buybacks ÷ market value', 1], ['Total yield', '%', x => paid(x.T) / mcap(x), '(Dividends + buybacks) ÷ market value', 1],
      ['Payout ratio', '%', x => -x.T('div') / x.T('ni'), 'Dividends paid ÷ net income', 0], ['Share of free cash flow returned', '%', x => paid(x.T) / fcf(x.T), '(Dividends + buybacks) ÷ free cash flow', 0], ['Change in share count', '%', x => { const b = x.back(1); return b.ok ? x.g('shd') / b.g('shd') - 1 : NaN; }, 'Change in diluted shares on last year; below zero means buybacks', -1]]],
    ['Per share', [
      ['Revenue per share', '$p', x => x.g('rev') / x.g('shd'), 'Revenue ÷ diluted shares', 1], ['Operating income per share', '$p', x => x.g('oi') / x.g('shd'), 'Operating income ÷ diluted shares', 1], ['Earnings per share', '$p', x => x.g('eps'), 'Net income ÷ diluted shares', 1], ['Operating cash flow per share', '$p', x => x.g('ocf') / x.g('shd'), 'Cash from operations ÷ diluted shares', 1], ['Free cash flow per share', '$p', x => fcf(x.g) / x.g('shd'), 'Free cash flow ÷ diluted shares', 1], ['Dividend per share', '$p', x => x.g('dps'), 'Dividends declared per share', 1],
      ['Book value per share', '$p', x => x.g('eq') / x.g('so'), "Shareholders' equity ÷ shares outstanding", 1], ['Cash and investments per share', '$p', x => liquid(x.g) / x.g('so'), 'Cash and investments ÷ shares outstanding', 1], ['Net cash per share', '$p', x => -netDebt(x.g) / x.g('so'), '(Cash and investments − debt) ÷ shares outstanding', 1], ['Share price at period end', '$p', x => x.p, 'Closing price in the last month of the period', 0]]],
    ...growthSet([['Revenue', x => x.g('rev')], ['Gross profit', x => x.g('gp')], ['EBITDA', x => ebitda(x.g)], ['Operating income', x => x.g('oi')], ['Net income', x => x.g('ni')], ['Earnings per share', x => x.g('eps')], ['Operating cash flow', x => x.g('ocf')], ['Free cash flow', x => fcf(x.g)], ['Free cash flow per share', x => fcf(x.g) / x.g('shd')], ['Dividend per share', x => x.g('dps')], ['R&D', x => x.g('rd'), 0], ['Capital spending', x => -x.g('capex'), 0], ['Stock pay', x => x.g('sbc'), -1], ['Total assets', x => x.g('ta'), 0], ['Book value per share', x => x.g('eq') / x.g('so')], ['Share price', x => x.p, 0]]),
  ],
  SOFI: [
    ['Valuation', [
      ['Market value', '$', mcap, 'Share price × shares outstanding', 0], ['Price to earnings', '×', x => pos(x.p, x.T('eps')), 'Share price ÷ diluted earnings per share, last 12 months', 0], ['Price to sales', '×', x => pos(mcap(x), x.T('rev')), 'Market value ÷ total net revenue', 0], ['Price to book', '×2', x => pos(mcap(x), x.g('eq')), "Market value ÷ shareholders' equity", 0], ['Price to tangible book', '×2', x => pos(mcap(x), tbv(x.g)), 'Market value ÷ (equity − goodwill − intangible assets)', 0], ['Earnings yield', '%', x => x.T('eps') / x.p, 'Earnings per share ÷ share price', 0]]],
    ['Bank profitability', [
      ['Return on equity', '%', x => x.T('ni') / x.A(g => g('eq')), "Net income ÷ average shareholders' equity", 1], ['Return on tangible equity', '%', x => x.T('ni') / x.A(tbv), 'Net income ÷ average tangible equity', 1], ['Return on assets', '%', x => x.T('ni') / x.A(g => g('ta')), 'Net income ÷ average total assets', 1], ['Net interest income to assets', '%', x => x.T('nii') / x.A(g => g('ta')), 'Net interest income ÷ average total assets', 1],
      ['Efficiency ratio', '%', x => costs(x.g) / x.g('rev'), 'Operating costs before credit losses ÷ total net revenue', -1], ['Pre-tax margin', '%', x => x.g('pt') / x.g('rev'), 'Income before tax ÷ total net revenue', 1], ['Net margin', '%', x => x.g('ni') / x.g('rev'), 'Net income ÷ total net revenue', 1], ['Effective tax rate', '%', x => pos(x.g('tax'), x.g('pt')), 'Income tax ÷ income before tax', 0]]],
    ['Revenue mix', [share('Net interest income share of revenue', 'nii'), share('Noninterest income share of revenue', 'nonii'), share('Customer fees share of revenue', 'fee'), ['Interest kept', '%', x => x.g('nii') / x.g('iit'), 'Net interest income ÷ interest income', 1]]],
    ['Costs', [share('Sales and marketing share of revenue', 'sm', -1), share('Technology share of revenue', 'rd', -1), share('Cost of operations share of revenue', 'cor', -1), share('General and administrative share of revenue', 'ga', -1), share('Stock pay share of revenue', 'sbc', -1), ['Stock pay to net income', '%', x => pos(x.T('sbc'), x.T('ni')), 'Stock-based pay ÷ net income, last 12 months', -1], share('Depreciation share of revenue', 'da', -1)]],
    ['Funding and strength', [
      ['Deposits to assets', '%', x => x.g('dep') / x.g('ta'), 'Total deposits ÷ total assets', 1], ['Deposits to liabilities', '%', x => x.g('dep') / x.g('tl'), 'Total deposits ÷ total liabilities', 1], ['Cost of deposits', '%', x => x.T('ied') / x.A(g => g('dep')), 'Interest paid on deposits ÷ average deposits', -1], ['Free deposits share', '%', x => x.g('nbd') / x.g('dep'), 'Noninterest-bearing deposits ÷ total deposits', 1],
      ['Debt to equity', '×2', x => x.g('debt') / x.g('eq'), "Debt ÷ shareholders' equity", -1], ['Debt to assets', '%', x => x.g('debt') / x.g('ta'), 'Debt ÷ total assets', -1], ['Equity to assets', '%', x => x.g('eq') / x.g('ta'), "Shareholders' equity ÷ total assets", 1], ['Tangible equity to tangible assets', '%', x => tbv(x.g) / (x.g('ta') - x.g('gw') - x.g('int')), '(Equity − goodwill − intangibles) ÷ (assets − goodwill − intangibles)', 1], ['Assets to equity', '×', x => x.g('ta') / x.g('eq'), "Total assets ÷ shareholders' equity", -1], ['Cash and securities to deposits', '%', x => (x.g('cash') + x.g('sti')) / x.g('dep'), '(Cash + investment securities) ÷ deposits', 1], ['Tangible book value', '$', x => tbv(x.g), 'Equity − goodwill − intangible assets', 1]]],
    ['Members', [
      ['Products per member', '×2', x => x.g('prd') / x.g('mem'), 'Total products ÷ members', 1], ['Revenue per member', '$p', x => x.T('rev') / x.g('mem'), 'Total net revenue, last 12 months ÷ members', 1], ['Net income per member', '$p', x => x.T('ni') / x.g('mem'), 'Net income, last 12 months ÷ members', 1], ['Deposits per member', '$p', x => x.g('dep') / x.g('mem'), 'Total deposits ÷ members', 1], ['Adjusted EBITDA margin', '%', x => x.g('aebitda') / x.g('anr'), 'Adjusted EBITDA ÷ adjusted net revenue, as the company defines them', 1],
      ['Lending contribution margin', '%', x => x.g('lp') / x.g('lr'), 'Contribution profit ÷ segment revenue', 1], ['Financial Services contribution margin', '%', x => x.g('fp') / x.g('fr'), 'Contribution profit ÷ segment revenue', 1], ['Technology Platform contribution margin', '%', x => x.g('tp') / x.g('tr'), 'Contribution profit ÷ segment revenue', 1]]],
    ['Per share', [
      ['Revenue per share', '$p', x => x.g('rev') / x.g('shd'), 'Total net revenue ÷ diluted shares', 1], ['Earnings per share', '$p', x => x.g('eps'), 'Net income ÷ diluted shares', 1], ['Book value per share', '$p', x => x.g('eq') / x.g('so'), "Shareholders' equity ÷ shares outstanding", 1], ['Tangible book value per share', '$p', x => tbv(x.g) / x.g('so'), 'Tangible equity ÷ shares outstanding', 1], ['Deposits per share', '$p', x => x.g('dep') / x.g('so'), 'Total deposits ÷ shares outstanding', 1], ['Change in share count', '%', x => { const b = x.back(1); return b.ok ? x.g('so') / b.g('so') - 1 : NaN; }, 'Change in shares outstanding on last year', -1], ['Share price at period end', '$p', x => x.p, 'Closing price in the last month of the period', 0]]],
    ...growthSet([['Revenue', x => x.g('rev')], ['Net interest income', x => x.g('nii')], ['Noninterest income', x => x.g('nonii')], ['Operating costs', x => costs(x.g), -1], ['Net income', x => x.g('ni')], ['Earnings per share', x => x.g('eps')], ['Deposits', x => x.g('dep')], ['Loans held for sale', x => x.g('lhs'), 0], ['Total assets', x => x.g('ta'), 0], ['Tangible book value per share', x => tbv(x.g) / x.g('so')], ['Members', x => x.g('mem')], ['Products', x => x.g('prd')], ['Shares outstanding', x => x.g('so'), -1], ['Stock pay', x => x.g('sbc'), -1]]).slice(0, 3),
  ],
};
const UNIT = { f: '$', s: '$', p: '$p', n: 'sh', c: 'ct' };
/** One series by id: "l:key" is a filed line, "m:name" a calculated metric. */
function series(t, m, id) {
  const key = t + m + id; if (cache[key]) return cache[key];
  const P = periods(t, m), clean = v => Number.isFinite(v) ? v : null;
  if (id.startsWith('l:')) {
    const k = id.slice(2), row = Object.values(FIN[t].rows).flat().find(r => r[0] === k);
    return cache[key] = { id, label: row[1], level: row[2], unit: UNIT[row[3]], vals: line(t, m, k), up: 0, how: 'As filed by the company' + (m === 'q' ? '; the fourth quarter is the full year less the first nine months' : m === 'l' ? '; the last four quarters added together' : ''), filed: true };
  }
  const d = CATALOGUE[t].flatMap(g => g[1]).find(r => r[0] === id.slice(2)); if (!d) return null;
  return cache[key] = { id, label: d[0], level: 1, unit: d[1], vals: P.map((_, i) => clean(d[2](at(t, m, i)))), up: d[4], how: d[3] };
}
/** A metric on the latest 12 months and the current price. */
const now = (t, name) => { const d = CATALOGUE[t].flatMap(g => g[1]).find(r => r[0] === name), v = d[2](at(t, 'l', FIN[t].Q.length - 1, FIN[t].price)); return Number.isFinite(v) ? v : null; };
const big = v => { const a = Math.abs(v), s = v < 0 ? '−' : ''; return a >= 1e6 ? `${s}$${(a / 1e6).toFixed(2)}tn` : a >= 1e3 ? `${s}$${(a / 1e3).toFixed(1)}bn` : `${s}$${a.toFixed(a < 10 ? 1 : 0)}m`; };
const fmt = (u, v) => { if (v == null) return '—'; const s = v < 0 ? '−' : '', a = Math.abs(v), c = n => a.toLocaleString('en-US', { minimumFractionDigits: n, maximumFractionDigits: n });
  if (u === '%') { const p = a * 100, n = p >= 1000 ? 0 : 1; return `${p < .05 ? '' : s}${p.toLocaleString('en-US', { minimumFractionDigits: n, maximumFractionDigits: n })}%`; }
  return u === '×' ? `${s}${c(1)}×` : u === '×2' ? `${s}${c(2)}×` : u === 'd' ? `${s}${c(0)} days` : u === '9' ? `${c(0)} of 9` : u === '$p' ? `${s}$${c(a >= 1000 ? 0 : 2)}` : u === 'sh' ? (a >= 1000 ? `${(a / 1000).toFixed(2)}bn` : `${c(0)}m`) : u === 'ct' ? `${c(1)}m` : big(v); };
