import { test } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { fires } from "../src/lib/alerts/rules";
import { priceValue, screenerValue } from "../src/lib/alerts/values";
import { addAlert, alertInput, checkAlerts, listAlerts, updateAlert } from "../src/lib/alerts/store";
import type { DailySeries, SeriesLoader } from "../src/lib/market-data/providers/yahoo-series";

const bar = (close: number, i: number) => ({ day: `2026-01-${String(i + 1).padStart(2, "0")}`, open: close, high: close, low: close, close, volume: 1, raw_high: close, raw_close: close });
const series = (quote: number): DailySeries => ({ symbol: "A", name: "A", currency: "USD", instrument_type: "EQUITY", bars: Array.from({ length: 20 }, (_, i) => bar(100 + i, i)),
  quote: { price: quote, day: "2026-01-21", at: "", previous_close: 119, day_high: null } });

test("values and comparisons", () => {
  assert.equal(priceValue("price", series(95)), 95);
  assert.ok(Math.abs(priceValue("day_change", series(113.05))! - -5) < 1e-9);
  assert.equal(priceValue("rsi", series(95)), 100); // completed closes only rise
  assert.equal(screenerValue("pe", { pe_ratio: 12 }), 12);
  assert.equal(screenerValue("score", { score: { value: 3.5 } }), 3.5);
  assert.equal(screenerValue("pe", { pe: null }), null);
  assert.equal(fires("below", null, 1), false);
  assert.equal(fires("above", 2, 2), false);
  assert.equal(fires("below", 0, 1), true);
  assert.equal(alertInput.safeParse({ symbol: "A", metric: "price", direction: "above", threshold: Number.NaN }).success, false);
});

test("one shot, every 15 minutes, switching on re-arms, missing screener row said", { skip: process.env.RUN_DB_INTEGRATION !== "1" }, async () => {
  const schema = `alerts_test_${process.pid}`;
  const admin = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  await admin.unsafe(`CREATE SCHEMA ${schema}`);
  for (const table of ["stock_alerts", "screener_rows"]) await admin.unsafe(`CREATE TABLE ${schema}.${table} (LIKE public.${table} INCLUDING ALL)`);
  const sql = postgres(process.env.DATABASE_URL!, { max: 2, connection: { search_path: schema }, onnotice: () => {} });
  try {
    let calls = 0, price = 120;
    const load: SeriesLoader = async () => { calls++; return series(price); };
    const at = (minutes: number) => new Date(Date.UTC(2026, 0, 21, 12, minutes));
    const { id } = await addAlert(sql, alertInput.parse({ symbol: "a", metric: "price", direction: "below", threshold: 100 }));
    await addAlert(sql, alertInput.parse({ symbol: "A", metric: "pe", direction: "below", threshold: 10 }));
    assert.deepEqual(await checkAlerts(sql, { load, now: at(0) }), { checked: 2, triggered: 0 });
    price = 90;
    assert.deepEqual(await checkAlerts(sql, { load, now: at(10) }), { checked: 0, triggered: 0 });
    assert.deepEqual(await checkAlerts(sql, { load, now: at(16) }), { checked: 2, triggered: 1 });
    assert.equal(calls, 2);
    let list = await listAlerts(sql);
    const fired = list.find((a) => a.id === id)!;
    assert.deepEqual([fired.is_active, fired.last_value, fired.triggered_at !== null], [false, 90, true]);
    assert.match(list.find((a) => a.metric === "pe")!.note!, /Not in the screener/);
    assert.deepEqual(await checkAlerts(sql, { load, now: at(40) }), { checked: 1, triggered: 0 }); // the fired one stays quiet
    await updateAlert(sql, id, { dismissed: true });
    await updateAlert(sql, id, { active: true });
    list = await listAlerts(sql);
    assert.deepEqual([list.find((a) => a.id === id)!.triggered_at, list.find((a) => a.id === id)!.dismissed_at], [null, null]);
    await sql`INSERT INTO screener_rows (symbol, name, metrics_json) VALUES ('A', 'A', ${sql.json({ pe: 8 })})`;
    assert.equal((await checkAlerts(sql, { load, now: at(60) })).triggered, 2);
  } finally {
    await sql.end();
    await admin.unsafe(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
});
