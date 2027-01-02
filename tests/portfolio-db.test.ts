import { test } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { addHolding, listActivity, listHoldings, listSnapshots, removeHolding, undo, write } from "../src/lib/portfolio/store";
import { backup, confirmImport, portfolioView, previewImport, restore } from "../src/lib/portfolio/service";
import { writeCsv } from "../src/lib/portfolio/csv";
import { holdingInput } from "../src/lib/portfolio/input";
import { SeriesError, type SeriesLoader } from "../src/lib/market-data/providers/yahoo-series";

const load: SeriesLoader = async (symbol) => {
  if (symbol === "NOPRICE") throw new SeriesError("unknown_symbol", "none");
  return { symbol, name: null, currency: "USD", instrument_type: "EQUITY", bars: [],
    quote: { price: symbol === "USDSGD=X" ? 1.25 : 200, day: "2026-12-24", at: "", previous_close: null, day_high: null } };
};

// Runs in its own schema, so a real portfolio in the same database is never touched.
test("portfolio: add, buy more, import, undo, export and restore", { skip: process.env.RUN_DB_INTEGRATION !== "1" }, async () => {
  const schema = `portfolio_test_${process.pid}`;
  const admin = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  await admin.unsafe(`CREATE SCHEMA ${schema}`);
  for (const table of ["portfolio_holdings", "portfolio_events", "portfolio_snapshots", "assets", "instruments", "listings", "research_runs"]) {
    await admin.unsafe(`CREATE TABLE ${schema}.${table} (LIKE public.${table} INCLUDING ALL)`);
  }
  const sql = postgres(process.env.DATABASE_URL!, { max: 4, connection: { search_path: schema }, onnotice: () => {} });
  try {
    const input = (o: Record<string, string>) => holdingInput.parse({ symbol: "AAPL", currency: "USD", broker: "B", ...o });
    await addHolding(sql, input({ quantity: "10", unit_cost: "100" }));
    const more = await addHolding(sql, input({ quantity: "5", unit_cost: "130" }));
    let [aapl] = await listHoldings(sql);
    assert.deepEqual([aapl.quantity, aapl.unit_cost], ["15", "110"]);

    const csv = "symbol,currency,quantity,unit_cost,broker\nAAPL,USD,20,111,B\nMSFT,USD,2,,B\n";
    const preview = await previewImport(sql, csv);
    assert.deepEqual(preview.rows.map((r) => r.action), ["update", "add"]);
    assert.equal((await listHoldings(sql)).length, 1); // preview writes nothing
    await confirmImport(sql, csv, preview.revision);
    assert.equal((await listHoldings(sql)).length, 2);
    await assert.rejects(confirmImport(sql, csv, preview.revision), { code: "PREVIEW_STALE" });
    await assert.rejects(confirmImport(sql, "symbol,currency,quantity\nIBM,USD,1\nIBM,USD,x", preview.revision), { code: "INVALID_CSV" });
    assert.equal((await listHoldings(sql)).length, 2); // all or nothing

    const view = await portfolioView(sql, "SGD", { load, now: new Date("2026-12-24T12:00:00Z") });
    assert.equal(view.total, "5500.00"); // 22 × 200 × 1.25
    assert.equal(view.gain, null); // MSFT has no cost
    assert.equal(view.snapshots.length, 1);
    assert.deepEqual(view.research, {});
    const [asset] = await sql`INSERT INTO assets (canonical_name, slug, asset_kind) VALUES ('Apple', 'apple-portfolio-test', 'equity') RETURNING id`;
    const [instrument] = await sql`INSERT INTO instruments (asset_id, name, instrument_type) VALUES (${asset.id}, 'Apple', 'common_stock') RETURNING id`;
    await sql`INSERT INTO listings (instrument_id, symbol, exchange, currency) VALUES (${instrument.id}, 'AAPL', 'NASDAQ', 'USD')`;
    const research = async () => (await portfolioView(sql, "SGD", { load, now: new Date("2026-12-24T12:00:00Z") })).research;
    assert.deepEqual(await research(), {}); // on file, but never researched
    await sql`INSERT INTO research_runs (asset_id, run_type, status) VALUES (${asset.id}, 'initial', 'completed')`;
    assert.deepEqual(await research(), { [(await listHoldings(sql)).find((h) => h.symbol === "AAPL")!.id]: asset.id });

    await assert.rejects(undo(sql, more.event_id!), { code: "UNDO_CONFLICT" }); // not the newest
    await undo(sql);
    [aapl] = await listHoldings(sql);
    assert.deepEqual([(await listHoldings(sql)).length, aapl.quantity, aapl.unit_cost], [1, "15", "110"]);

    // A later change the history doesn't know about must not be overwritten.
    await sql`UPDATE portfolio_holdings SET quantity = 99 WHERE id = ${aapl.id}`;
    await assert.rejects(undo(sql), { code: "UNDO_CONFLICT" });
    assert.equal((await listHoldings(sql))[0].quantity, "99");
    await sql`UPDATE portfolio_holdings SET quantity = 15 WHERE id = ${aapl.id}`;

    // Undoing a removal is refused if the same position has been added again since.
    await removeHolding(sql, aapl.id);
    await sql`INSERT INTO portfolio_holdings (symbol, name, broker, currency, quantity) VALUES ('AAPL', 'AAPL', 'B', 'USD', 1)`;
    await assert.rejects(undo(sql), { code: "UNDO_CONFLICT" });
    await sql`DELETE FROM portfolio_holdings`;
    await undo(sql);
    assert.equal((await listHoldings(sql))[0].id, aapl.id);

    assert.match(writeCsv(await listHoldings(sql)), /"AAPL".*"15","110"/);
    const saved = await backup(sql);
    await write(sql, "test", (current) => ({ summary: "wipe", changes: current.map((h) => ({ before: h, after: null })) }));
    await restore(sql, JSON.parse(JSON.stringify(saved)));
    assert.deepEqual((await listHoldings(sql)).map((h) => [h.symbol, h.quantity]), [["AAPL", "15"]]);
    assert.equal((await listActivity(sql))[0].can_undo, true);

    await addHolding(sql, holdingInput.parse({ symbol: "NOPRICE", currency: "USD", quantity: "1" }));
    const partial = await portfolioView(sql, "USD", { load, now: new Date("2026-12-26T12:00:00Z") });
    assert.equal(partial.not_counted.length, 1);
    assert.equal((await listSnapshots(sql, "USD")).length, 0); // nothing recorded while something isn't counted
  } finally {
    await sql.end();
    await admin.unsafe(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
});
