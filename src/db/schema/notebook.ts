import { date, doublePrecision, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { assets } from "./core";
import { research_runs } from "./workflow";
import { source_documents } from "./corpus";

export const notebook_pins = pgTable("notebook_pins", {
  id: uuid("id").primaryKey().defaultRandom(),
  asset_id: uuid("asset_id").notNull().references(() => assets.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  ref_key: text("ref_key").notNull(),
  frequency: text("frequency").notNull().default(""),
  note: text("note").notNull().default(""),
  position: integer("position").notNull().default(0),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updated_at: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("notebook_pins_asset_idx").on(t.asset_id, t.position),
  uniqueIndex("notebook_pins_unique_ref").on(t.asset_id, t.kind, t.ref_key, t.frequency),
]);

export const notebook_kpis = pgTable("notebook_kpis", {
  id: uuid("id").primaryKey().defaultRandom(),
  asset_id: uuid("asset_id").notNull().references(() => assets.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  metric_key: text("metric_key").notNull(),
  segment: text("segment"),
  bear_line: doublePrecision("bear_line"),
  bull_line: doublePrecision("bull_line"),
  note: text("note").notNull().default(""),
  position: integer("position").notNull().default(0),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updated_at: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("notebook_kpis_asset_idx").on(t.asset_id, t.position)]);

export const notebook_annotations = pgTable("notebook_annotations", {
  id: uuid("id").primaryKey().defaultRandom(),
  asset_id: uuid("asset_id").notNull().references(() => assets.id, { onDelete: "cascade" }),
  research_run_id: uuid("research_run_id").references(() => research_runs.id, { onDelete: "set null" }),
  section_id: text("section_id").notNull(),
  section_title: text("section_title").notNull().default(""),
  section_coverage: jsonb("section_coverage").notNull().default([]),
  exhibit_key: text("exhibit_key"),
  paragraph_index: integer("paragraph_index"),
  quote: text("quote").notNull().default(""),
  anchor_kind: text("anchor_kind").notNull().default("report"),
  source_document_id: uuid("source_document_id").references(() => source_documents.id, { onDelete: "set null" }),
  body: text("body").notNull(),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updated_at: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("notebook_annotations_asset_idx").on(t.asset_id, t.created_at),
  index("notebook_annotations_research_run_id_idx").on(t.research_run_id),
]);

export const notebook_journal_entries = pgTable("notebook_journal_entries", {
  id: uuid("id").primaryKey().defaultRandom(),
  asset_id: uuid("asset_id").notNull().references(() => assets.id, { onDelete: "cascade" }),
  research_run_id: uuid("research_run_id").references(() => research_runs.id, { onDelete: "set null" }),
  entry_date: date("entry_date").notNull(),
  thesis: text("thesis").notNull().default(""),
  price: doublePrecision("price"),
  currency: text("currency"),
  change_my_mind: text("change_my_mind").notNull().default(""),
  body: text("body").notNull().default(""),
  kpi_snapshot: jsonb("kpi_snapshot").notNull().default([]),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updated_at: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("notebook_journal_asset_idx").on(t.asset_id, t.entry_date),
  index("notebook_journal_entries_research_run_id_idx").on(t.research_run_id),
]);
