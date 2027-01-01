import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { schema } from "./schemas";

export { schema };

const connectionString = process.env.DATABASE_URL!;

const globalForDb = globalThis as typeof globalThis & {
  researchDbClient?: ReturnType<typeof postgres>;
  researchSqlClient?: ReturnType<typeof postgres>;
};
// drizzle changes how its client reads dates, so plain SQL needs a client of its own. Each open connection costs
// PostgreSQL several MB: they are kept while pages are in use and closed after half a minute without a query.
const IDLE = { idle_timeout: 30 };
const client = globalForDb.researchDbClient ?? postgres(connectionString, IDLE);
const rawClient = globalForDb.researchSqlClient ?? postgres(connectionString, IDLE);
if (process.env.NODE_ENV !== "production") {
  globalForDb.researchDbClient = client;
  globalForDb.researchSqlClient = rawClient;
}
export const db = drizzle(client, { schema });
export const sqlClient = rawClient;
