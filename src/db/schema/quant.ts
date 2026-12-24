import { check, date, jsonb, pgTable, primaryKey, text, timestamp, uuid, index } from "drizzle-orm/pg-core";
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
