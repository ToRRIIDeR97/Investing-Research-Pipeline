// The Financials tab: summary, three statements, ratios and segments, all driven by metrics.js.
const FT = { summary: 'Summary', master: 'Master table', income: 'Income', balance: 'Balance sheet', cash: 'Cash flow', ratios: 'Ratios', segments: 'Segments' };
const STMT = { income: 'Income', balance: 'Balance sheet', cash: 'Cash flow', segments: 'Segments' };
const F = { m: 'a', range: '10', show: 'Amounts', q: '', pins: {}, open: {}, unit: 'm' };
const PINS = { AAPL: { income: ['l:rev', 'l:ni', 'l:eps'], balance: ['m:Cash and investments', 'm:Total debt', 'l:eq'], cash: ['l:ocf', 'm:Free cash flow', 'l:bb'], ratios: ['m:Return on invested capital', 'm:Price to earnings', 'm:Free cash flow margin'], segments: [] },
  SOFI: { income: ['l:rev', 'l:nii', 'l:ni'], balance: ['l:dep', 'l:lhs', 'l:eq'], cash: ['l:ocf', 'l:cdep', 'l:capex'], ratios: ['m:Return on tangible equity', 'm:Price to tangible book', 'm:Efficiency ratio'], segments: ['l:mem', 'l:prd', 'l:aebitda'] } };
/** Calculated rows that belong under each statement. */
const EXTRA = {
  AAPL: { income: [['Margins', ['Gross margin', 'EBITDA margin', 'Operating margin', 'Net margin', 'R&D share of revenue', 'SG&A share of revenue', 'Effective tax rate']], ['Growth on last year', ['Revenue growth', 'Gross profit growth', 'Operating income growth', 'Net income growth', 'Earnings per share growth']]],
    balance: [['Debt and cash', ['Total debt', 'Cash and investments', 'Net debt', 'Working capital', 'Debt to equity', 'Current ratio']], ['Per share', ['Book value per share', 'Cash and investments per share', 'Net cash per share']]],
    cash: [['Free cash flow', ['Free cash flow', 'Free cash flow after stock pay', 'Free cash flow per share', 'Free cash flow margin', 'Free cash flow to net income', 'Free cash flow growth']], ['Returned to shareholders', ['Dividends and buybacks', 'Share of free cash flow returned', 'Total yield']]], segments: [['Margins', ['Products gross margin', 'Services gross margin']]] },
  SOFI: { income: [['Margins and costs', ['Net margin', 'Pre-tax margin', 'Efficiency ratio', 'Net interest income share of revenue', 'Sales and marketing share of revenue', 'Technology share of revenue', 'Stock pay share of revenue']], ['Growth on last year', ['Revenue growth', 'Net interest income growth', 'Noninterest income growth', 'Operating costs growth']]],
    balance: [['Bank strength', ['Deposits to assets', 'Equity to assets', 'Tangible equity to tangible assets', 'Tangible book value', 'Debt to equity', 'Cash and securities to deposits']], ['Per share', ['Book value per share', 'Tangible book value per share', 'Deposits per share']]], cash: [],
    segments: [['Per member and margins', ['Products per member', 'Revenue per member', 'Net income per member', 'Lending contribution margin', 'Financial Services contribution margin', 'Technology Platform contribution margin', 'Adjusted EBITDA margin']]] } };
const HEADS = { AAPL: { income: { rev: 'Revenue to operating income', oth: 'Operating income to net income', epsb: 'Per share and other' }, balance: { cash: 'What it owns', ap: 'What it owes', apic: 'What shareholders own', so: 'Shares' }, cash: { ni2: 'Operations', capex: 'Investing', div: 'Financing', txp: 'Also paid' }, segments: { s1: 'By product', r1: 'By region' } },
  SOFI: { income: { iil: 'Interest', fee: 'Fees and other income', rd: 'Costs', pt: 'Profit', epsb: 'Per share' }, balance: { cash: 'What it owns', ibd: 'What it owes', tmp: 'What shareholders own', so: 'Shares' }, cash: { ni2: 'Operations', capex: 'Investing', cdep: 'Financing' }, segments: { lr: 'Revenue by segment', lp: 'Contribution profit', aebitda: 'As the company adjusts it', mem: 'Members and products' } } };
const isLine = u => ['%', '×', '×2', 'd', '9'].includes(u);
const cellFmt = (u, v, filed) => { if (v == null) return '—'; if (u !== '$' || (!filed && curTab() === 'ratios')) return fmt(u, v); const s = v < 0 ? '−' : '', a = Math.abs(v); return s + (F.unit === 'bn' ? (a / 1000).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : a.toLocaleString('en-US', { maximumFractionDigits: a < 100 ? 1 : 0 })); };
const span = (t, m) => { const n = periods(t, m).length, k = F.range === 'All' ? n : +F.range * (m === 'a' ? 1 : 4), first = curTab() === 'segments' ? Math.max(0, line(t, m, t === 'AAPL' ? 's1' : 'lr').findIndex(v => v != null)) : 0; return Math.max(first, n - k); };
const cardW = () => innerWidth <= 620 ? innerWidth * .86 - 40 : 365;
const enough = s => s && s.vals.filter(v => v != null).length > 0;
/** Bars for amounts, a line for ratios. Hover or focus a period to read it. */
function chart(s, P, { h = 150, avg = false, w = cardW() } = {}) {
  const W = Math.round(w), v = s.vals, ok = v.filter(x => x != null); if (!ok.length) return '<p class="mut sm" style="padding:40px 0;text-align:center">Not reported for these periods</p>';
  const ln = isLine(s.unit) || s.unit === 'px', n = v.length; let hi = Math.max(...ok), lo = Math.min(...ok); if (!ln) { hi = Math.max(0, hi); lo = Math.min(0, lo); } const pad = (hi - lo || Math.abs(hi) || 1) * .08; if (ln) { hi += pad; lo -= pad; }
  const top = 20, bot = h - 24, y = k => top + (hi - k) / (hi - lo || 1) * (bot - top), cx = i => (i + .5) * W / n, bw = Math.min(46, W / n * .66), last = v.findLastIndex(x => x != null), every = Math.ceil(n / (W / 62)), mean = ok.reduce((a, b) => a + b, 0) / ok.length;
  let b = '';
  if (avg) b += `<line x1="0" x2="${W}" y1="${y(mean)}" y2="${y(mean)}" stroke="var(--ink4)" stroke-dasharray="4 4"/>`;
  if (ln) { let d = '', pen = false; v.forEach((x, i) => { if (x == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${cx(i).toFixed(1)} ${y(x).toFixed(1)}`; pen = true; }); b += `<path d="${d}" fill="none" stroke="var(--navy)" stroke-width="2" stroke-linejoin="round"/>`; if (n < 25) v.forEach((x, i) => { if (x != null) b += `<circle cx="${cx(i)}" cy="${y(x)}" r="${i === last ? 4.5 : 3}" fill="${i === last ? 'var(--navy)' : 'var(--tile)'}" stroke="var(--navy)" stroke-width="1.5"/>`; }); }
  else { b += `<line x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}" stroke="var(--line3)"/>`; v.forEach((x, i) => { if (x != null) b += `<rect x="${cx(i) - bw / 2}" y="${Math.min(y(x), y(0))}" width="${bw}" height="${Math.max(1.5, Math.abs(y(x) - y(0)))}" rx="${Math.min(4, bw / 4)}" fill="${i === last ? 'var(--navy)' : 'var(--navy2)'}"/>`; }); }
  P.forEach((p, i) => { if ((n - 1 - i) % every === 0) b += `<text x="${Math.max(p.length * 3.6, cx(i))}" y="${h - 5}" text-anchor="${i === n - 1 && n > 12 ? 'end' : 'middle'}">${p}</text>`; });
  P.forEach((p, i) => { b += `<rect class="hit" x="${i * W / n}" y="0" width="${W / n}" height="${h - 20}" data-tip="${p}|${fmt(s.unit === 'px' ? '$p' : s.unit, v[i])}"/>`; });
  return `<svg viewBox="0 0 ${W} ${h}" width="100%" role="img" aria-label="${s.label}, ${P[0]} to ${P.at(-1)}, latest ${fmt(s.unit === 'px' ? '$p' : s.unit, v[last])}">${b}</svg>`;
}
const cut = (s, from) => ({ ...s, vals: s.vals.slice(from) });
const mini = (v, w = 76, h = 24) => { const p = v.map((y, i) => [i, y]).filter(q => q[1] != null); if (p.length < 2) return ''; const lo = Math.min(...p.map(q => q[1])), hi = Math.max(...p.map(q => q[1])), X = i => 3 + i / (v.length - 1) * (w - 6), Y = k => h - 4 - (k - lo) / (hi - lo || 1) * (h - 8), e = p.at(-1); return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${p.map(q => X(q[0]).toFixed(1) + ',' + Y(q[1]).toFixed(1)).join(' ')}" fill="none" stroke="var(--navy3)" stroke-width="1.6"/><circle cx="${X(e[0])}" cy="${Y(e[1])}" r="2.6" fill="var(--navy)"/></svg>`; };
/** Change on a year earlier: points for percentages, per cent for everything else. */
function change(s, m) {
  const i = s.vals.findLastIndex(v => v != null), a = s.vals[i], b = s.vals[i - lagOf(m)]; if (a == null || b == null) return ['', 'mut'];
  const pt = s.unit === '%', d = pt ? (a - b) * 100 : b > 0 ? (a / b - 1) * 100 : NaN; if (!Number.isFinite(d)) return ['', 'mut'];
  return [`${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(1)}${pt ? ' pts' : '%'}`, !s.up || Math.abs(d) < .05 ? 'mut' : d > 0 === s.up > 0 ? 'up' : 'down'];
}
const cagr = (s, m, n) => { const i = s.vals.length - 1, a = s.vals[i], b = s.vals[i - n * lagOf(m)]; return a > 0 && b > 0 ? (a / b) ** (1 / n) - 1 : null; };
/** The rows of one sub-tab, as [heading, [series ids]] groups. */
function groupsOf(t, tab) {
  if (tab === 'ratios') return CATALOGUE[t].map(([g, r]) => [g, r.map(x => 'm:' + x[0])]);
  const out = []; let g; for (const [k] of FIN[t].rows[STMT[tab]]) { const h = HEADS[t][tab][k]; if (h || !g) out.push(g = [h || '', []]); g[1].push('l:' + k); }
  return out.concat((EXTRA[t][tab] || []).map(([n, r]) => [n, r.map(x => 'm:' + x), true]));
}
const base = (t, tab, k) => tab === 'balance' ? 'l:ta' : tab === 'cash' || tab === 'income' || tab === 'segments' ? 'l:rev' : null;
/** Applies the "Show as" choice to a filed amount. */
function shown(t, tab, s, show = F.show) {
  if (show === 'Amounts' || !s.filed) return s;
  const L = lagOf(F.m), b = series(t, F.m, base(t, tab));
  if (show === 'Growth') return { ...s, unit: '%', vals: s.vals.map((v, i) => { const p = s.vals[i - L]; return v == null || p == null || p <= 0 ? null : v / p - 1; }) };
  return s.unit !== '$' ? { ...s, vals: s.vals.map(() => null) } : { ...s, unit: '%', vals: s.vals.map((v, i) => v == null || !b.vals[i] ? null : v / b.vals[i]) };
}
function table(t, tab) {
  const from = span(t, F.m), P = periods(t, F.m).slice(from).map(p => periodLabel(t, F.m, p)), R = tab === 'ratios', q = F.q.trim().toLowerCase(), pins = pinned(t, tab);
  const yrs = [3, 5, 10].filter(n => R || series(t, F.m, base(t, tab)) && groupsOf(t, tab).some(g => !g[2] && g[1].some(id => cagr(series(t, F.m, id), F.m, n) != null)));
  const cols = R ? ['Now', '5-year<br>average'] : yrs.map(n => `Growth<br>${n} years`), W = P.length + cols.length + 2;
  const body = groupsOf(t, tab).map(([g, ids, calc], gi) => {
    const rows = ids.map(id => series(t, F.m, id)).filter(s => enough(s) && (!q || (s.label + ' ' + g).toLowerCase().includes(q))); if (!rows.length) return '';
    const key = t + tab + g, open = q || (F.open[key] ?? (R ? gi < 4 : true));
    return `<tr class="gh"><th colspan="${W}" scope="colgroup"><button data-group="${key}" data-open="${open ? 1 : ''}" aria-expanded="${!!open}"><i class="chev"></i>${g || 'Statement'} <span class="mut">${rows.length}</span></button></th></tr>` + (open ? rows.map(raw => {
      const s = shown(t, tab, raw), v = s.vals.slice(from), i5 = s.vals.slice(-5 * lagOf(F.m)).filter(x => x != null);
      const end = R ? [fmt(s.unit, now(t, s.label)), i5.length >= 4 ? fmt(s.unit, i5.reduce((a, b) => a + b, 0) / i5.length) : '—'] : yrs.map(n => { const c = ['%', '×', '×2', '9'].includes(raw.unit) ? null : cagr(raw, F.m, n); return fmt('%', c); });
      return `<tr class="${raw.level === 0 ? 'tot' : ''}"><th scope="row"><span class="rowh"><button class="pin" data-pin="${raw.id}" aria-pressed="${pins.includes(raw.id)}" aria-label="Chart ${raw.label}"><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M2 12V7M7 12V2M12 12V5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button><button class="nm" data-metric="${raw.id}">${raw.label}</button></span></th><td class="tr">${mini(v)}</td>${v.map((x, i) => `<td class="${i === v.length - 1 ? 'now' : ''}">${cellFmt(s.unit, x)}</td>`).join('')}${end.map((e, i) => `<td class="${i ? '' : 'first'} end">${e}</td>`).join('')}</tr>`;
    }).join('') : '');
  }).join('');
  return `<div class="tw" id="tw" tabindex="0" aria-label="${FT[tab]} table"><table class="ft"><thead><tr><th scope="col">${R ? 'Ratio' : F.show !== 'Amounts' ? F.show : F.unit === 'bn' ? 'US$ billions' : 'US$ millions'}</th><th class="tr">Trend</th>${P.map(p => `<th scope="col">${p}</th>`).join('')}${cols.map((c, i) => `<th scope="col" class="${i ? '' : 'first'} end">${c}</th>`).join('')}</tr></thead><tbody>${body || `<tr><td colspan="${W}" style="text-align:left;padding:30px 0">Nothing matches “${esc(F.q)}”. Try a shorter word, such as margin or cash.</td></tr>`}</tbody></table></div>`;
}
const pinned = (t, tab) => tab === 'master' ? M.sel[t].map(x => x[0]) : F.pins[t + tab] || PINS[t][tab];
function tray(t, tab) {
  const ids = pinned(t, tab), from = span(t, F.m), P = periods(t, F.m).slice(from).map(p => periodLabel(t, F.m, p));
  return ids.length ? `<div class="tray">${ids.map(id => { const s = series(t, F.m, id), c = change(s, F.m), i = s.vals.findLastIndex(v => v != null); return `<section class="card cc"><div class="row"><button class="nm" data-metric="${id}">${s.label}</button><button class="x" data-pin="${id}" aria-label="Remove ${s.label} chart">×</button></div><div class="row" style="justify-content:flex-start;align-items:baseline;margin:2px 0 6px"><span class="num" style="font-size:22px">${fmt(s.unit, s.vals[i])}</span><span class="${c[1]} sm">${c[0] ? c[0] + ' on the year' : ''}</span></div>${chart(cut(s, from), P)}</section>`; }).join('')}</div>` : '';
}
const STACK = ['var(--navy)', '#3D5A78', '#6B87A3', '#9DB1C4', '#CBD5DF'];
function stack(t, keys, title) {
  const from = Math.max(span(t, F.m), periods(t, F.m).findIndex((_, i) => line(t, F.m, keys[0])[i] != null)), P = periods(t, F.m).slice(from).map(p => periodLabel(t, F.m, p)), S = keys.map(k => cut(series(t, F.m, 'l:' + k), from)), tot = P.map((_, i) => S.reduce((a, s) => a + (s.vals[i] || 0), 0)), hi = Math.max(...tot), W = 560, H = 230, n = P.length, bw = Math.min(52, W / n * .68), every = Math.ceil(n / 7); let b = '';
  P.forEach((p, i) => { let y = H - 24; S.forEach((s, j) => { const h = (s.vals[i] || 0) / hi * (H - 44); if (h > 0) b += `<rect x="${(i + .5) * W / n - bw / 2}" y="${y - h}" width="${bw}" height="${Math.max(1, h - 2)}" rx="2" fill="${STACK[j]}"/>`; y -= h; }); if ((n - 1 - i) % every === 0) b += `<text x="${(i + .5) * W / n}" y="${H - 6}" text-anchor="middle">${p}</text>`; b += `<rect class="hit" x="${i * W / n}" y="0" width="${W / n}" height="${H - 22}" data-tip="${p}|${S.map(s => s.label + ' ' + fmt('$', s.vals[i])).join('|')}"/>`; });
  return `<section class="card"><h3>${title}</h3><svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${title}">${b}</svg><ul class="leg">${S.map((s, j) => `<li><i style="background:${STACK[j]}"></i>${s.label}<b>${Math.round((s.vals.at(-1) || 0) / tot.at(-1) * 100)}%</b></li>`).join('')}</ul></section>`;
}
/** The plain-English summary. Every sentence is chosen by a rule from the figures beside it. */
function summary(t) {
  const n = k => now(t, k), p = v => fmt('%', v), X = [];
  const add = (q, head, id, group) => X.push([q, head, 'm:' + id, group]);
  if (t === 'AAPL') {
    const g = n('Revenue growth'), g5 = n('Revenue, 5-year growth'); add('Is it growing?', `${g > .1 ? 'Yes, fast' : g > .03 ? 'Yes, steadily' : g > 0 ? 'Barely' : 'No'}. Revenue rose ${p(g)} in the last 12 months, against ${p(g5)} a year over five years.`, 'Revenue growth', 'Growth on last year');
    add('Is it a good business?', `${n('Operating margin') > .2 ? 'Yes' : 'Only modestly'}. It keeps ${Math.round(n('Operating margin') * 100)} cents of each dollar of sales as operating profit, and services earn a ${p(n('Services gross margin'))} gross margin.`, 'Operating margin', 'Profitability');
    add('Does it use money well?', `${n('Return on invested capital') > .15 ? 'Very' : 'Not especially'}. It earns ${p(n('Return on invested capital'))} on the capital invested in it.`, 'Return on invested capital', 'Returns on capital');
    const pe = n('Price to earnings'), h = series(t, 'a', 'm:Price to earnings').vals.slice(-10), rank = h.filter(v => v < pe).length; add('Is it expensive?', `${rank >= 8 ? 'Yes, against its own past' : rank >= 4 ? 'About usual for it' : 'No, against its own past'}. It trades at ${fmt('×', pe)} earnings, higher than ${rank} of its last 10 year-ends.`, 'Price to earnings', 'Valuation');
    add('Is it financially safe?', `${n('Net debt') < 0 ? `Yes. Cash and investments beat debt by ${big(-n('Net debt'))}` : `It owes ${big(n('Net debt'))} more than it holds`}.`, 'Net debt', 'Financial strength');
    add('Is the profit real cash?', `${n('Free cash flow to net income') > .9 ? 'Yes' : 'Not fully'}. Free cash flow was ${p(n('Free cash flow to net income'))} of net income.`, 'Free cash flow to net income', 'Cash flow quality');
    add('What do shareholders get back?', `${big(n('Dividends and buybacks'))} in dividends and buybacks, a ${p(n('Total yield'))} yield at today's price.`, 'Dividends and buybacks', 'Returned to shareholders');
    add('Does it run efficiently?', `${n('Cash conversion cycle') < 0 ? `Yes. It collects cash ${Math.abs(Math.round(n('Cash conversion cycle')))} days before it pays suppliers` : `It waits ${Math.round(n('Cash conversion cycle'))} days for its cash`}.`, 'Cash conversion cycle', 'Efficiency');
  } else {
    const g = n('Revenue growth'), g3 = n('Revenue, 3-year growth'); add('Is it growing?', `${g > .1 ? 'Yes, fast' : 'Slowly'}. Net revenue rose ${p(g)} in the last 12 months, against ${p(g3)} a year over three years.`, 'Revenue growth', 'Growth on last year');
    add('Is it a profitable bank?', `${n('Return on tangible equity') > .15 ? 'Yes' : n('Return on tangible equity') > 0 ? 'Only modestly' : 'No'}. It earns ${p(n('Return on tangible equity'))} on tangible equity.`, 'Return on tangible equity', 'Bank profitability');
    add('Are costs under control?', `Improving. Running costs take ${Math.round(n('Efficiency ratio') * 100)} cents of each dollar of revenue, from ${Math.round(series(t, 'l', 'm:Efficiency ratio').vals.at(-5) * 100)} a year ago.`, 'Efficiency ratio', 'Bank profitability');
    add('Is it well funded?', `Mostly by deposits, which cover ${p(n('Deposits to assets'))} of assets and cost ${p(n('Cost of deposits'))} a year.`, 'Deposits to assets', 'Funding and strength');
    const e = series(t, 'l', 'm:Equity to assets').vals; add('Is it financially safe?', `${e.at(-1) < e.at(-5) ? 'Cushion is shrinking' : 'Cushion is growing'}. Equity is ${p(e.at(-1))} of assets, from ${p(e.at(-5))} a year ago.`, 'Equity to assets', 'Funding and strength');
    add('Is it expensive?', `It trades at ${fmt('×2', n('Price to tangible book'))} tangible book, against ${fmt('×2', series(t, 'a', 'm:Price to tangible book').vals.at(-1))} at the end of 2025.`, 'Price to tangible book', 'Valuation');
    add('Are members worth more?', `Yes. Each brings in ${fmt('$p', n('Revenue per member'))} a year and holds ${n('Products per member').toFixed(2)} products.`, 'Revenue per member', 'Members');
    add('Are shareholders being diluted?', `${n('Change in share count') > .02 ? 'Yes' : 'Not much'}. Shares outstanding rose ${p(n('Change in share count'))} in a year.`, 'Change in share count', 'Per share');
  }
  const key = t === 'AAPL' ? ['Market value', 'Price to earnings', 'EV to EBITDA', 'Free cash flow yield', 'Revenue growth', 'Net margin', 'Return on equity', 'Net debt'] : ['Market value', 'Price to earnings', 'Price to tangible book', 'Net margin', 'Revenue growth', 'Return on equity', 'Efficiency ratio', 'Deposits to assets'];
  return `<section class="keys">${key.map(k => { const d = CATALOGUE[t].flatMap(g => g[1]).find(r => r[0] === k); return `<button class="key" data-metric="m:${k}"><span class="mut sm">${k}</span><span class="num">${fmt(d[1], n(k))}</span></button>`; }).join('')}</section>
  <section class="card" style="padding-block:8px">${X.map(([q, a, id, g]) => { const s = series(t, 'a', id), l = enough(s) && s.vals.filter(v => v != null).length > 1 ? s : series(t, 'l', id); return `<a class="ans" href="#/company/${t}/financials/ratios" data-goto="${g}"><span class="q"><span class="mut sm">${q}</span><b>${a}</b></span>${mini(l.vals.slice(-20), 110, 34)}<span class="num">${fmt(s.unit, n(id.slice(2)))}</span><i class="arr"></i></a>`; }).join('')}</section>
  <p class="mut sm">Figures cover the last 12 months to ${periodLabel(t, 'q', FIN[t].Q.at(-1))} and the $${FIN[t].price.toFixed(2)} close on 23 December. The sentences follow fixed rules, so they always match the numbers.</p>`;
}
function financials(t, tab) {
  const total = CATALOGUE[t].flatMap(g => g[1]).filter(r => enough(series(t, 'q', 'm:' + r[0])) || enough(series(t, 'a', 'm:' + r[0]))).length;
  const head = `<div class="subnav">${pills('ftab', Object.entries(FT).map(([k, v]) => [k, v, `#/company/${t}/financials/${k}`]), tab)}</div>`;
  if (tab === 'master') return head + master(t);
  if (tab === 'summary') return head + `<div class="stack">${summary(t)}</div>`;
  const ctl = `<div class="ctl">${seg('m', [...(t === 'SOFI' && tab === 'segments' ? [] : [['a', 'Annual']]), ['q', 'Quarterly'], ['l', 'Last 12 months']], F.m)}${seg('range', [['5', '5 years'], ['10', '10 years'], ['All', 'All']], F.range)}${tab === 'ratios' ? '' : `<label class="sel">Show <select id="show">${['Amounts', 'Growth', tab === 'balance' ? 'Share of assets' : 'Share of revenue'].map(o => `<option ${F.show === o || (F.show.startsWith('Share') && o.startsWith('Share')) ? 'selected' : ''}>${o}</option>`).join('')}</select></label>${seg('unit', [['m', '$m'], ['bn', '$bn']], F.unit)}`}<input class="q find2" id="fq" type="search" placeholder="${tab === 'ratios' ? `Search ${total} ratios` : 'Find a line'}" aria-label="Find a row" value="${esc(F.q)}"><button class="b2" data-act="copytable">Copy table</button></div>`;
  const seg2 = tab === 'segments' ? `<div class="g2">${t === 'AAPL' ? stack(t, ['s1', 's2', 's3', 's4', 's5'], 'Revenue by product') + stack(t, ['r1', 'r2', 'r3', 'r4', 'r5'], 'Revenue by region') : stack(t, ['lr', 'fr', 'tr'], 'Revenue by segment, before corporate items') + stack(t, ['prf', 'prl'], 'Products held by members').replaceAll('$', '')}</div>` : '';
  const note = { income: 'Tap a name for its chart, history and meaning. Tap the bars to chart it above.', balance: '“Other” rows hold everything the company doesn’t list separately, so each section adds up to the filed total.', cash: 'Money going out is shown with a minus sign. “Other” rows make each section add up to the filed total.', ratios: '“Now” uses the last 12 months and the latest price. Valuation in past periods uses the price in the period’s last month.', segments: t === 'AAPL' ? 'Apple started reporting these five groups in this form in 2020 results, so history starts there.' : 'SoFi’s latest release covers nine quarters, so there’s no yearly history yet.' }[tab];
  return head + `<div class="stack">${ctl}<div id="tray">${tray(t, tab)}</div>${seg2}<section class="card tcard">${table(t, tab)}</section><p class="mut sm">${note}${t === 'SOFI' ? ' SoFi listed in 2021; share counts before that aren’t comparable and are left out.' : ''} Sources: SEC filings and company results releases.</p></div>`;
}
function metricPanel(t, id) {
  let m = F.m; let s = series(t, m, id); if (!enough(s) || s.vals.filter(v => v != null).length < 3) { m = 'q'; s = series(t, m, id); }
  const P = periods(t, m).map(p => periodLabel(t, m, p)), first = s.vals.findIndex(v => v != null), v = s.vals.slice(first), ok = v.filter(x => x != null), c = change(s, m), at = f => { const x = f(...ok); return P[s.vals.indexOf(x)]; };
  const nw = id.startsWith('m:') ? now(t, id.slice(2)) : null, li = s.vals.findLastIndex(x => x != null), tab = curTab(), on = pinned(t, tab)?.includes(id);
  const cg = [1, 3, 5, 10].map(n => [n, cagr(s, m, n)]).filter(x => x[1] != null && !['%', '×', '×2', 'd', '9'].includes(s.unit));
  return `<div class="row"><div><h2>${s.label}</h2><p class="mut sm">${FIN[t].name}, ${{ a: 'yearly', q: 'quarterly', l: 'last 12 months' }[m]}</p></div><button class="x" data-close aria-label="Close">×</button></div>
  <div class="row" style="justify-content:flex-start;align-items:baseline;margin:14px 0 8px"><span class="num" style="font-size:34px">${fmt(s.unit, s.vals[li])}</span><span class="${c[1]}">${c[0] ? c[0] + ' on the year' : ''}</span></div>${chart({ ...s, vals: v }, P.slice(first), { h: 230, avg: isLine(s.unit), w: Math.min(472, innerWidth - 48) })}
  <dl class="facts">${[nw != null && ['Now', fmt(s.unit, nw)], ['Average', fmt(s.unit, ok.reduce((a, b) => a + b, 0) / ok.length)], ['Highest', `${fmt(s.unit, Math.max(...ok))} <span class="mut">${at(Math.max)}</span>`], ['Lowest', `${fmt(s.unit, Math.min(...ok))} <span class="mut">${at(Math.min)}</span>`], ...cg.map(([n, x]) => [`Growth, ${n === 1 ? 'last year' : n + ' years'}`, fmt('%', x) + (n > 1 ? ' <span class="mut">a year</span>' : '')])].filter(Boolean).map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl>
  <div class="call"><b>${s.filed ? 'Where it comes from' : 'How it’s worked out'}</b><p class="sub">${s.how}.</p></div>${tab && tab !== 'summary' ? `<button class="b1" data-pin="${id}">${on ? 'Remove from charts' : 'Add to charts'}</button>` : ''}`;
}
