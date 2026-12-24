import { check, index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { research_runs } from "./workflow";

export const valuation_scenarios = pgTable("valuation_scenarios", {
  id: uuid("id").primaryKey().defaultRandom(),
  research_run_id: uuid("research_run_id").notNull().references(() => research_runs.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  rationale: text("rationale").notNull().default(""),
  source: text("source").notNull().default("user"),
  change_json: jsonb("change_json").notNull(),
  result_json: jsonb("result_json").notNull(),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updated_at: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("valuation_scenarios_run_name").on(t.research_run_id, t.name),
  index("valuation_scenarios_run_idx").on(t.research_run_id, t.created_at),
  check("valuation_scenarios_source_check", sql`${t.source} IN ('user', 'assistant')`),
]);
