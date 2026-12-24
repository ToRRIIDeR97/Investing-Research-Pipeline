import { index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const saved_charts = pgTable(
  "saved_charts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    definition_json: jsonb("definition_json").notNull(),
    created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("saved_charts_created_at_idx").on(table.created_at)]
);
