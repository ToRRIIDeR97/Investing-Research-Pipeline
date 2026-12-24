import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildResearchMemo, exitText } from '../src/lib/research/reporting/research-memo';
import { cutLead, dayText, decisionLabel, gapText, headline, moveOdds, oddsOf, plainProse, sharePrice, shortName, stopReason, testName, viewOf, weighted, worthToday } from '../src/lib/research/reporting/display';
import { formatAxis, formatCell, formatValue } from '../src/lib/financials/format';

const fixture = JSON.parse(readFileSync('Implementations/research-memo/fixtures/sofi-0c9a2731.json', 'utf8'));
const memo = () => buildResearchMemo(fixture.artifacts, fixture.report_document, { runStatus: 'completed' })!;
const priced = (price: number | null) => { const m = memo(); m.verdict.price = price; return m; };

test('stored keys never reach the reader', () => {
  assert.equal(plainProse('Watch total_revenue and free_cash_flow.'), 'Watch total revenue and free cash flow.');
  assert.equal(plainProse('See https://example.com/a_b_c for more'), 'See https://example.com/a_b_c for more');
  assert.equal(plainProse('A ratio of 0.123456789'), 'A ratio of 0.1235');
  assert.equal(plainProse(null), '');
  assert.equal(exitText('Perpetuity growth 0.02'), 'Grows 2% a year after that');
  assert.equal(decisionLabel('approved_for_tracking'), 'Approved for tracking');
  assert.equal(decisionLabel(null), null);
});

test('the headline and the view follow the numbers', () => {
  const m = memo();
  assert.equal(headline(m, 'SoFi Technologies, Inc.'), 'SoFi Technologies costs more than even our best case says it’s worth');
  assert.equal(viewOf(m).label, 'Not worth the price');
  assert.match(headline(priced(5), 'SoFi'), /costs more than we think/);
  assert.match(headline(priced(1.12), 'SoFi'), /priced about right/);
  assert.match(headline(priced(0.5), 'SoFi'), /looks cheap/);
  assert.equal(viewOf(priced(0.5)).tone, 'good');
  assert.match(headline(priced(null), 'SoFi'), /worth about \$1\.13 a share/);
  m.verdict.valuationComplete = false;
  assert.equal(viewOf(m).label, 'Not valued yet');
});

test('names, prices, gaps and days read plainly', () => {
  assert.equal(shortName('Apple Inc.'), 'Apple');
  assert.equal(shortName('The Walt Disney Company'), 'The Walt Disney');
  assert.equal(sharePrice(-1.79), 'Below $0');
  assert.equal(sharePrice(null), '—');
  assert.equal(gapText(-1.2), 'Wiped out');
  assert.equal(gapText(-0.92), '−92%');
  assert.equal(gapText(0.001), '0%');
  assert.equal(dayText('2026-11-18'), '18 November 2026');
  assert.equal(dayText('soon'), '—');
  const { lead, rest } = cutLead(`${'One short sentence. '.repeat(30)}End.`, 100);
  assert.ok(lead.length <= 101 && lead.endsWith('.') && rest.endsWith('End.'));
});

test('odds always add up and give the weighted value', () => {
  const odds = oddsOf(memo());
  assert.deepEqual(odds, { bear: 30, base: 50, bull: 20 });
  assert.ok(Math.abs(weighted(memo().verdict.values, odds)! - 1.376) < 0.001);
  assert.deepEqual(moveOdds(odds, 'bear', 90), { bear: 90, base: 0, bull: 10 });
  assert.deepEqual(moveOdds(odds, 'bull', 120), { bear: 0, base: 0, bull: 100 });
  const out = worthToday(2, 20, { growth: 10, multiple: 10, wanted: 10, years: 5 });
  assert.ok(Math.abs(out.value - 20) < 1e-9 && Math.abs(out.gap!) < 1e-9 && Math.abs(out.yearly! - 0.1) < 1e-9);
});

test('financial figures are formatted one way', () => {
  assert.equal(formatValue('money', 478.8e9), '$479bn');
  assert.equal(formatValue('money', -56.8e9), '−$56.8bn');
  assert.equal(formatValue('pct', -0.0001), '0.0%');
  assert.equal(formatValue('perShare', 8.98), '$8.98');
  assert.equal(formatValue('times', NaN), '—');
  assert.equal(formatCell('money', 478.834e9, 'm'), '478,834');
  assert.equal(formatCell('money', null, 'bn'), '—');
  assert.equal(formatAxis('money', 0), '$0');
});

test("a stopped run explains itself without stored names or ids", () => {
  const text = stopReason("Primary financial statements are incomplete or do not reconcile. Inspect financial_statement_set coverage. Document d683c8f9-bf8b-4144-b6b9-ed0283715e32 is still incomplete");
  assert.match(text, /didn’t add up/);
  assert.equal(stopReason("Document d683c8f9-bf8b-4144-b6b9-ed0283715e32 for source_discovery could not be read. Retry later."), "Document for source discovery could not be read.");
  assert.match(stopReason(null), /before the report was ready/);
  assert.equal(testName("price yfinance only + Macro/liquidity confirmation"), "Price trend, confirmed by macro/liquidity");
});
