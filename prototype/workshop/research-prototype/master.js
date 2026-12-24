// The master table: every filed line, segment and ratio in one table, under one chart.
// One chart, period switch, two-handle date slider and coloured chips, as in Stock Unlock's Financials screen.
const HUE = ['#2B5C94', '#E08A2E', '#1F9A86', '#8C6BD1', '#C0507A'];
const M = { kind: 'bar', show: 'Amounts', range: {}, sel: { AAPL: [['l:rev', 0], ['l:ni', 1]], SOFI: [['l:rev', 0], ['l:ni', 1]] }, shut: {}, q: '', full: false };
const SECTIONS = [['income', 'Income'], ['balance', 'Balance sheet'], ['cash', 'Cash flow'], ['segments', 'Segments'], ['ratios', 'Ratios']];
/** First and last visible period. The slider sets both; changing the period length starts again at the last ten years. */
function mRange(t) { const n = periods(t, F.m).length, k = t + F.m; return M.range[k] ||= [Math.max(0, n - (F.m === 'a' ? 10 : 12)), n - 1]; }
const mLabels = t => periods(t, F.m).map(p => periodLabel(t, F.m, p));
const FAMILY = { '$': 'US dollars', $p: 'Dollars a share', '%': 'Per cent', '×': 'Times', '×2': 'Times', d: 'Days', '9': 'Score', sh: 'Shares', ct: 'Members and products' };
/** Round axis steps, about three to a panel. */
function ticks(lo, hi) { const raw = (hi - lo) / 3 || 1, p = 10 ** Math.floor(Math.log10(raw)), s = [1, 2, 2.5, 5, 10].map(x => x * p).find(x => x >= raw), out = []; for (let v = Math.ceil(lo / s - 1e-9) * s; v <= hi + s * 1e-6; v += s) out.push(Math.abs(v) < s * 1e-6 ? 0 : v); return out; }
const axisFmt = (u, v) => u === '$' && !v ? '$0' : u === '$' ? big(v).replace(/\.0(?=[a-z])/, '') : fmt(u, v).replace(/\.0(?=[%×])/, '');
/** Metrics that share a unit share a panel. Different units get their own panel, so no chart has two scales. */
function mChart(t) {
  const [a, b] = mRange(t), P = mLabels(t).slice(a, b + 1), S = M.sel[t].map(([id, h]) => ({ ...cut(series(t, F.m, id), 0), hue: HUE[h] })).map(s => ({ ...s, vals: s.vals.slice(a, b + 1) }));
  if (!S.length) return '<p class="sub mempty">Pick rows in the table to chart them here.</p>';
  const fam = [...new Set(S.map(s => FAMILY[s.unit]))], W = Math.max(300, Math.min(1326, innerWidth - 2 * Math.max(16, innerWidth * .025)) - (innerWidth <= 620 ? 28 : 48)), L = 58, n = P.length, H = fam.length === 1 ? 236 : fam.length === 2 ? 170 : 140, cw = (W - L) / n, cx = i => L + (i + .5) * cw, every = Math.ceil(n / ((W - L) / 58));
  const tip = i => [P[i], ...S.map(s => `<i style='background:${s.hue}'></i>${esc(s.label)}<em>${fmt(s.unit, s.vals[i])}</em>`)].join('|');
  return fam.map((f, fi) => {
    const G = S.filter(s => FAMILY[s.unit] === f), ok = G.flatMap(s => s.vals.filter(v => v != null)), last = fi === fam.length - 1, h = H + (last ? 24 : 6), bot = H - 4, u = G[0].unit; if (!ok.length) return `<p class="mut sm" style="padding:18px 0">${G.map(s => s.label).join(', ')}: not reported for these dates</p>`;
    let hi = Math.max(...ok), lo = Math.min(...ok); if (M.kind === 'bar') { hi = Math.max(0, hi); lo = Math.min(0, lo); } const pad = (hi - lo || Math.abs(hi) || 1) * (M.kind === 'line' ? .06 : 0); hi += hi > 0 || M.kind === 'line' ? pad : 0; lo -= lo < 0 || M.kind === 'line' ? pad : 0;
    const T = ticks(lo, hi), step = T[1] - T[0]; if (M.kind === 'bar' && step) { if (hi > 0) hi = Math.ceil(hi / step - 1e-9) * step; if (lo < 0) lo = Math.floor(lo / step + 1e-9) * step; }
    const y = v => 26 + (hi - v) / (hi - lo) * (bot - 26); let g = `<text x="0" y="12" class="ax">${f}</text>`;
    for (const k of ticks(lo, hi)) g += `<line x1="${L}" x2="${W}" y1="${y(k)}" y2="${y(k)}" stroke="var(--${k === 0 ? 'line3' : 'line2'})"/><text x="${L - 10}" y="${y(k) + 4}" text-anchor="end">${axisFmt(u, k)}</text>`;
    if (M.kind === 'bar') { const bw = Math.min(34, (cw * .74 - (G.length - 1) * 2) / G.length); G.forEach((s, j) => s.vals.forEach((v, i) => { if (v == null) return; const x = cx(i) - (G.length * (bw + 2) - 2) / 2 + j * (bw + 2); g += `<rect x="${x.toFixed(1)}" y="${Math.min(y(v), y(0)).toFixed(1)}" width="${Math.max(1, bw).toFixed(1)}" height="${Math.max(1.5, Math.abs(y(v) - y(0))).toFixed(1)}" rx="${Math.min(4, bw / 4)}" fill="${s.hue}"/>`; })); }
    else G.forEach(s => { let d = '', pen = false; s.vals.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${cx(i).toFixed(1)} ${y(v).toFixed(1)}`; pen = true; }); g += `<path d="${d}" fill="none" stroke="${s.hue}" stroke-width="2.2" stroke-linejoin="round"/>`; if (n < 26) s.vals.forEach((v, i) => { if (v != null) g += `<circle cx="${cx(i)}" cy="${y(v)}" r="4" fill="${s.hue}" stroke="var(--tile)" stroke-width="2"/>`; }); });
    if (last) P.forEach((p, i) => { if ((n - 1 - i) % every === 0) g += `<text x="${i === n - 1 && cw < 46 ? W : cx(i)}" y="${h - 4}" text-anchor="${i === n - 1 && cw < 46 ? 'end' : 'middle'}">${p}</text>`; });
    P.forEach((_, i) => { g += `<rect class="hit" x="${L + i * cw}" y="20" width="${cw}" height="${bot - 20}" data-tip="${tip(i)}"/>`; });
    return `<svg viewBox="0 0 ${W} ${h}" width="100%" role="img" aria-label="${esc(G.map(s => s.label).join(', '))}, ${P[0]} to ${P.at(-1)}">${g}</svg>`;
  }).join('');
}
/** A sentence-free growth figure for each chip, over the dates on screen. */
function mChips(t) {
  const [a, b] = mRange(t); return M.sel[t].map(([id, h]) => { const s = series(t, F.m, id), v = s.vals, yrs = (b - a) / lagOf(F.m), g = ['$', '$p', 'sh', 'ct'].includes(s.unit) && yrs >= 1 && v[a] > 0 && v[b] > 0 ? (v[b] / v[a]) ** (1 / yrs) - 1 : null; return `<span class="mchip"><i style="background:${HUE[h]}"></i><button class="nm" data-metric="${id}">${s.label}</button>${g == null ? '' : `<span class="mut">${fmt('%', g)} a year</span>`}<button class="x" data-mpin="${id}" aria-label="Remove ${s.label}">×</button></span>`; }).join('');
}
const mDates = t => { const [a, b] = mRange(t), L = mLabels(t); return [L[a], L[b]]; };
function mSlider(t) { const [a, b] = mRange(t), n = periods(t, F.m).length - 1, d = mDates(t); return `<div class="dual" style="--a:${a / n * 100}%;--b:${b / n * 100}%"><input type="range" data-mr="0" min="0" max="${n}" value="${a}" aria-label="First period" aria-valuetext="${d[0]}"><input type="range" data-mr="1" min="0" max="${n}" value="${b}" aria-label="Last period" aria-valuetext="${d[1]}"></div>`; }
function mTable(t) {
  const [a, b] = mRange(t), P = mLabels(t).slice(a, b + 1), L = lagOf(F.m), q = M.q.trim().toLowerCase(), sel = new Map(M.sel[t]), ltm = F.m !== 'l', W = P.length + 5;
  let count = 0; const body = SECTIONS.map(([tab, name]) => {
    const inner = groupsOf(t, tab).filter(g => !g[2]).map(([g, ids]) => {
      const rows = ids.map(id => series(t, F.m, id)).filter(s => enough(s) && (!q || `${s.label} ${g} ${name}`.toLowerCase().includes(q))); if (!rows.length) return ''; count += rows.length;
      const key = t + tab + g, open = q || !M.shut[key];
      return (g ? `<tr class="gh"><th colspan="${W}" scope="colgroup"><button data-mgroup="${key}" aria-expanded="${!!open}"><i class="chev"></i>${g}</button></th></tr>` : '') + (open ? rows.map(raw => {
        const only = M.show === 'Growth' || M.show.startsWith('Share'), s = only ? shown(t, tab, raw, M.show) : raw, on = sel.has(raw.id), r = tab === 'ratios', put = (u, v) => r ? fmt(u, v) : cellFmt(u, v, true), tw = ltm && (!only || r) ? (r ? now(t, raw.label) : (FIN[t].Q.at(-1).endsWith('-4') ? series(t, 'a', raw.id) : series(t, 'l', raw.id)).vals.at(-1)) : null;
        const main = `<tr class="${raw.level === 0 ? 'tot' : ''} ${on ? 'pick' : ''}"><th scope="row"><span class="rowh"><button class="tick" data-mpin="${raw.id}" aria-pressed="${on}" aria-label="Chart ${esc(raw.label)}" ${on ? `style="background:${HUE[sel.get(raw.id)]};border-color:transparent"` : ''}></button><button class="nm" data-metric="${raw.id}">${raw.label}</button></span></th>${s.vals.slice(a, b + 1).map((v, i) => `<td class="${i === P.length - 1 ? 'now' : ''}">${put(s.unit, v)}</td>`).join('')}${ltm ? `<td class="end first">${tw == null ? '' : put(raw.unit, tw)}</td>` : ''}${[3, 5, 10].map((n, i) => { const c = ['%', '×', '×2', '9', 'd'].includes(raw.unit) ? undefined : cagr(raw, F.m, n); return `<td class="end ${!ltm && !i ? 'first' : ''}">${c === undefined ? '' : fmt('%', c)}</td>`; }).join('')}</tr>`;
        if (M.show !== 'Amounts and growth' || ['%', '×', '×2', '9', 'd'].includes(raw.unit)) return main;
        return main + `<tr class="gr2"><th scope="row">Growth on last year</th>${raw.vals.slice(a, b + 1).map((v, i) => { const p = raw.vals[a + i - L], g2 = v == null || p == null || p <= 0 ? null : v / p - 1; return `<td class="${i === P.length - 1 ? 'now' : ''}">${fmt('%', g2)}</td>`; }).join('')}<td colspan="${ltm ? 4 : 3}" class="first"></td></tr>`;
      }).join('') : '');
    }).join('');
    return inner && `<tr class="sec2" id="ms-${tab}"><th colspan="${W}" scope="colgroup"><span>${name}</span></th></tr>${inner}`;
  }).join('');
  return `<div class="tw" id="tw" tabindex="0" aria-label="Master table"><table class="ft mt" data-count="${count}"><thead><tr><th scope="col">${M.show === 'Growth' ? 'Growth on last year' : M.show.startsWith('Share') ? 'Share of revenue or assets' : F.unit === 'bn' ? 'US$ billions' : 'US$ millions'}</th>${P.map(p => `<th scope="col">${p}</th>`).join('')}${ltm ? '<th scope="col" class="end first">Last 12<br>months</th>' : ''}${[3, 5, 10].map((n, i) => `<th scope="col" class="end ${!ltm && !i ? 'first' : ''}">Growth<br>${n} years</th>`).join('')}</tr></thead><tbody>${body || `<tr><td colspan="${W}" style="text-align:left;padding:30px 18px">Nothing matches “${esc(M.q)}”. Try a shorter word, such as margin or cash.</td></tr>`}</tbody></table></div>`;
}
const mCount = t => SECTIONS.flatMap(([tab]) => groupsOf(t, tab).filter(g => !g[2]).flatMap(g => g[1])).filter(id => enough(series(t, F.m, id))).length;
function master(t) {
  const d = mDates(t);
  return `<div class="stack ${M.full ? 'mfull' : ''}" id="mwrap"><section class="card mcard" ${M.full ? 'hidden' : ''}><div class="ctl">${seg('m', [['q', 'Quarterly'], ['l', 'Last 12 months'], ['a', 'Yearly']], F.m)}${seg('mkind', [['bar', 'Bars'], ['line', 'Lines']], M.kind)}</div><div id="mchart">${mChart(t)}</div><div class="mrange"><b id="md0">${d[0]}</b>${mSlider(t)}<b id="md1">${d[1]}</b></div><div class="mchips" id="mchips">${mChips(t)}</div></section>
  <section class="card tcard"><div class="mbar"><div class="row"><nav class="jump" aria-label="Jump to a section">${SECTIONS.map(([k, l], i) => `<button data-jump="${k}" class="${i ? '' : 'on'}">${l}</button>`).join('')}</nav><button class="b2" data-act="mfull">${M.full ? 'Exit full screen' : 'Full screen'}</button></div><div class="ctl">${M.full ? seg('m', [['q', 'Quarterly'], ['l', 'Last 12 months'], ['a', 'Yearly']], F.m) : ''}<input class="q find2" id="mq" type="search" placeholder="Search ${mCount(t)} rows" aria-label="Find a row" value="${esc(M.q)}"><label class="sel">Show <select id="mshow">${['Amounts', 'Amounts and growth', 'Growth', 'Share of total'].map(o => `<option ${o === M.show ? 'selected' : ''}>${o}</option>`).join('')}</select></label>${seg('unit', [['m', '$m'], ['bn', '$bn']], F.unit)}<button class="b2" data-act="copytable">Copy table</button></div></div><div id="mtab">${mTable(t)}</div></section>
  <p class="mut sm">Tick up to five rows to chart them. Rows in different units get their own panel. Growth over 3, 5 and 10 years is a yearly rate up to the latest period.${t === 'SOFI' ? ' SoFi’s segments go back nine quarters.' : ''} Sources: SEC filings and company results releases.</p></div>`;
}
/** Adds or removes a charted row. A row keeps its colour until it is removed. */
function mPin(t, id) { const L = M.sel[t], i = L.findIndex(x => x[0] === id); if (i >= 0) { L.splice(i, 1); return 'Removed from the chart'; } if (L.length >= HUE.length) return 'The chart holds five rows. Remove one first.'; L.push([id, HUE.findIndex((_, h) => !L.some(x => x[1] === h))]); return 'Added to the chart'; }
/** Redraws the chart, chips and table without touching the controls, so a slider drag or search keeps focus. */
function mDraw(t, what = 'all') {
  const w = $('#tw'), top = w.scrollTop, left = w.scrollLeft; $('#mchart').innerHTML = mChart(t); $('#mchips').innerHTML = mChips(t); $('#mtab').innerHTML = mTable(t); const n = $('#tw'); n.scrollTop = what === 'search' ? 0 : top; n.scrollLeft = what === 'pin' ? left : toNow(n); mSpy();
}
function mSpy() { const w = $('#tw'); if (!$('.jump') || !w) return; let on; for (const [k] of SECTIONS) { const e = $('#ms-' + k); if (e && (!on || e.offsetTop <= w.scrollTop + 60)) on = k; } $$('.jump button').forEach(b => { b.classList.toggle('on', b.dataset.jump === on); b.disabled = !$('#ms-' + b.dataset.jump); }); }
let mFrame; document.addEventListener('input', e => { const x = e.target, t = route().a; if (x.id === 'mq') { M.q = x.value; mDraw(t, 'search'); }
  if (x.dataset.mr) { const r = mRange(t), i = +x.dataset.mr, gap = 2, n = +x.max; r[i] = i ? Math.max(+x.value, r[0] + gap) : Math.min(+x.value, r[1] - gap); x.value = r[i]; const d = x.parentNode, L = mDates(t); d.style.setProperty(i ? '--b' : '--a', r[i] / n * 100 + '%'); x.setAttribute('aria-valuetext', L[i]); $('#md' + i).textContent = L[i]; cancelAnimationFrame(mFrame); mFrame = requestAnimationFrame(() => mDraw(t)); } });
document.addEventListener('scroll', e => { if (e.target.id === 'tw') mSpy(); }, true);
document.addEventListener('click', e => { const t = route().a, q = s => e.target.closest(s); let b;
  if (b = q('[data-mpin]')) { const id = b.dataset.mpin, m = mPin(t, id); mDraw(t, 'pin'); $(`.mt [data-mpin="${id}"]`)?.focus({ preventScroll: true }); toast(m); }
  else if (b = q('[data-mgroup]')) { M.shut[b.dataset.mgroup] = b.getAttribute('aria-expanded') === 'true'; mDraw(t, 'pin'); }
  else if (b = q('[data-jump]')) { const w = $('#tw'), s = $('#ms-' + b.dataset.jump); w.scrollTo({ top: s.offsetTop - $('.mt thead').offsetHeight, behavior: calm() ? 'auto' : 'smooth' }); } });
document.addEventListener('change', e => { if (e.target.id === 'mshow') { M.show = e.target.value; mDraw(route().a, 'pin'); } });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && M.full && !$('#dlg').open) ACT.mfull(); });
