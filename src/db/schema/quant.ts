import { check, date, index, jsonb, numeric, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { assets } from "./core";
import { sql } from "drizzle-orm";

export const quant_snapshots = pgTable("quant_snapshots", {
  ticker: text("ticker").notNull(),
  as_of_day: date("as_of_day").notNull(),
  status: text("status").notNull(),
  snapshot_json: jsonb("snapshot_json").notNull(),
  computed_at: timestamp("computed_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.ticker, t.as_of_day] }),
  check("quant_snapshots_status_check", sql`${t.status} IN ('ok', 'partial', 'failed')`),
]);

export const watchlist_items = pgTable("watchlist_items", {
  ticker: text("ticker").primaryKey(),
  name: text("name"),
  asset_id: uuid("asset_id").references(() => assets.id, { onDelete: "set null" }),
  added_at: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("watchlist_items_asset_id_idx").on(table.asset_id),
]);

export const quick_briefs = pgTable("quick_briefs", {
  id: uuid("id").primaryKey().defaultRandom(),
  ticker: text("ticker").notNull(),
  status: text("status").notNull().default("running"),
  steps_json: jsonb("steps_json").notNull().default([]),
  result_json: jsonb("result_json"),
  error: text("error"),
  cost_usd: numeric("cost_usd").notNull().default("0"),
  started_at: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  completed_at: timestamp("completed_at", { withTimezone: true }),
}, (t) => [
  index("quick_briefs_ticker_idx").on(t.ticker, t.started_at),
  uniqueIndex("quick_briefs_running_idx").on(t.ticker).where(sql`${t.status} = 'running'`),
  check("quick_briefs_status_check", sql`${t.status} IN ('running', 'completed', 'failed')`),
]);
