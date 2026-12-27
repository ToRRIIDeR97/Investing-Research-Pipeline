import { bigint, boolean, check, date, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

const at = (name: string) => timestamp(name, { withTimezone: true });

export const security_identities = pgTable("security_identities", {
  yahoo_symbol: text("yahoo_symbol").primaryKey(),
  name: text("name"),
  exchange_suffix: text("exchange_suffix"),
  mic: text("mic"),
  country: text("country"),
  local_code: text("local_code"),
  filing_source: text("filing_source"),
  entity_scheme: text("entity_scheme"),
  entity_id: text("entity_id"),
  warehouse_key: bigint("warehouse_key", { mode: "bigint" }),
  match: text("match").notNull().default("none"),
  status: text("status").notNull(),
  candidates_json: jsonb("candidates_json").notNull().default([]),
  reason: text("reason"),
  checked_at: at("checked_at").notNull().defaultNow(),
}, (t) => [
  index("security_identities_entity_idx").on(t.filing_source, t.entity_id),
  check("security_identities_status_check", sql`${t.status} IN ('mapped', 'ambiguous', 'unmapped')`),
]);

export const fundamental_snapshots = pgTable("fundamental_snapshots", {
  symbol: text("symbol").primaryKey(),
  primary_origin: text("primary_origin").notNull(),
  fundamentals_json: jsonb("fundamentals_json").notNull(),
  retrieved_at: at("retrieved_at").notNull().defaultNow(),
});

export const screener_rows = pgTable("screener_rows", {
  symbol: text("symbol").primaryKey(),
  name: text("name").notNull(),
  sector: text("sector"),
  industry: text("industry"),
  country: text("country"),
  currency: text("currency"),
  primary_origin: text("primary_origin"),
  metrics_json: jsonb("metrics_json").notNull().default({}),
  error: text("error"),
  updated_at: at("updated_at").notNull().defaultNow(),
}, (t) => [index("screener_rows_sector_idx").on(t.sector)]);

export const saved_screens = pgTable("saved_screens", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  definition_json: jsonb("definition_json").notNull(),
  created_at: at("created_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("saved_screens_name_idx").on(sql`lower(${t.name})`)]);

export const portfolio_holdings = pgTable("portfolio_holdings", {
  id: uuid("id").primaryKey().defaultRandom(),
  symbol: text("symbol").notNull(),
  name: text("name").notNull(),
  broker: text("broker").notNull().default(""),
  currency: text("currency").notNull(),
  asset_class: text("asset_class").notNull().default("Equity"),
  quantity: numeric("quantity").notNull(),
  unit_cost: numeric("unit_cost"),
  manual_price: numeric("manual_price"),
  priced_on: date("priced_on"),
  created_at: at("created_at").notNull().defaultNow(),
  updated_at: at("updated_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("portfolio_holdings_position_idx").on(t.symbol, t.broker, t.currency),
  check("portfolio_holdings_amounts_check", sql`${t.quantity} >= 0 AND (${t.unit_cost} IS NULL OR ${t.unit_cost} >= 0) AND (${t.manual_price} IS NULL OR ${t.manual_price} >= 0)`),
]);

export const portfolio_events = pgTable("portfolio_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  sequence: bigint("sequence", { mode: "number" }).generatedAlwaysAsIdentity(),
  kind: text("kind").notNull(),
  summary: text("summary").notNull(),
  changes_json: jsonb("changes_json").notNull(),
  undone_at: at("undone_at"),
  created_at: at("created_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("portfolio_events_sequence_idx").on(t.sequence)]);

export const portfolio_snapshots = pgTable("portfolio_snapshots", {
  day: date("day").notNull(),
  currency: text("currency").notNull(),
  value: numeric("value").notNull(),
  cost: numeric("cost"),
  holdings: integer("holdings").notNull(),
}, (t) => [primaryKey({ columns: [t.day, t.currency] })]);

export const stock_alerts = pgTable("stock_alerts", {
  id: uuid("id").primaryKey().defaultRandom(),
  symbol: text("symbol").notNull(),
  metric: text("metric").notNull(),
  direction: text("direction").notNull(),
  threshold: numeric("threshold").notNull(),
  is_active: boolean("is_active").notNull().default(true),
  last_value: numeric("last_value"),
  checked_at: at("checked_at"),
  triggered_at: at("triggered_at"),
  dismissed_at: at("dismissed_at"),
  created_at: at("created_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("stock_alerts_rule_idx").on(t.symbol, t.metric, t.direction, t.threshold),
  check("stock_alerts_direction_check", sql`${t.direction} IN ('above', 'below')`),
]);

/** Statements read from one filing or annual report: found by a reader, dropped into the inbox, or uploaded. */
export const statement_documents = pgTable("statement_documents", {
  id: uuid("id").primaryKey().defaultRandom(),
  symbol: text("symbol").notNull(),
  source: text("source").notNull(),
  document_key: text("document_key").notNull(),
  title: text("title").notNull(),
  url: text("url"),
  sha256: text("sha256").notNull(),
  period_end: date("period_end"),
  currency: text("currency"),
  status: text("status").notNull(),
  statements_json: jsonb("statements_json"),
  checks_json: jsonb("checks_json").notNull().default([]),
  reader_version: integer("reader_version").notNull(),
  created_at: at("created_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("statement_documents_key_idx").on(t.symbol, t.source, t.document_key),
  check("statement_documents_status_check", sql`${t.status} IN ('accepted', 'rejected')`),
]);

/** Every period ever read from a company's filings. Rows are updated when a filing restates them and never deleted. */
export const filed_statements = pgTable("filed_statements", {
  id: uuid("id").primaryKey().defaultRandom(),
  symbol: text("symbol").notNull(),
  source: text("source").notNull(),
  /** The filer the figures belong to, so correcting a wrong match doesn't bring its figures back. */
  entity_id: text("entity_id").notNull(),
  period_type: text("period_type").notNull(),
  period_end: date("period_end").notNull(),
  fiscal_year: integer("fiscal_year"),
  currency: text("currency").notNull(),
  origin: text("origin").notNull(),
  values_json: jsonb("values_json").notNull(),
  created_at: at("created_at").notNull().defaultNow(),
  updated_at: at("updated_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("filed_statements_period_idx").on(t.symbol, t.source, t.entity_id, t.period_type, t.period_end),
  check("filed_statements_period_type_check", sql`${t.period_type} IN ('annual', 'quarterly')`),
]);

/**
 * One row per filing that has been read, with the figures taken from it. Filings a source lists that aren't here are new.
 * The files themselves are not kept.
 */
export const filing_ledger = pgTable("filing_ledger", {
  id: uuid("id").primaryKey().defaultRandom(),
  source: text("source").notNull(),
  entity_id: text("entity_id").notNull(),
  filing_key: text("filing_key").notNull(),
  form: text("form"),
  filed: date("filed"),
  /** Null when the filing holds no figures, or the source hasn't published them yet. */
  values_json: jsonb("values_json"),
  reader_version: integer("reader_version").notNull(),
  checked_at: at("checked_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("filing_ledger_key_idx").on(t.source, t.entity_id, t.filing_key)]);
