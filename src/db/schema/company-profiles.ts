import { check, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const company_profiles = pgTable("company_profiles", {
  key: text("key").primaryKey(),
  status: text("status").notNull(),
  profile_json: jsonb("profile_json"),
  error: text("error"),
  fetched_at: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("company_profiles_status_check", sql`${t.status} IN ('resolved', 'not_found', 'failed')`),
]);
