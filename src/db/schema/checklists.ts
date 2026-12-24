import { boolean, doublePrecision, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { assets } from "./core";
import { research_runs } from "./workflow";

export const investment_checklists = pgTable("investment_checklists", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  items_json: jsonb("items_json").notNull(),
  is_default: boolean("is_default").notNull().default(false),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updated_at: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("investment_checklists_name_unique").on(t.name),
  uniqueIndex("investment_checklists_one_default").on(t.is_default).where(sql`${t.is_default}`),
]);

export const checklist_evaluations = pgTable("checklist_evaluations", {
  id: uuid("id").primaryKey().defaultRandom(),
  asset_id: uuid("asset_id").notNull().references(() => assets.id, { onDelete: "cascade" }),
  research_run_id: uuid("research_run_id").references(() => research_runs.id, { onDelete: "set null" }),
  checklist_id: uuid("checklist_id").references(() => investment_checklists.id, { onDelete: "set null" }),
  checklist_json: jsonb("checklist_json").notNull(),
  results_json: jsonb("results_json").notNull(),
  score: integer("score").notNull(),
  max: integer("max").notNull(),
  percent: doublePrecision("percent"),
  unknown: integer("unknown").notNull(),
  judged_by: text("judged_by").notNull().default("none"),
  judgement_note: text("judgement_note").notNull().default(""),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("checklist_evaluations_asset_idx").on(t.asset_id, t.created_at),
  index("checklist_evaluations_research_run_id_idx").on(t.research_run_id),
]);
