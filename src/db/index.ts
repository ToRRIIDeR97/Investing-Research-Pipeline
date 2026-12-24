import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { schema } from "./schemas";

export { schema };

const connectionString = process.env.DATABASE_URL!;

const globalForDb = globalThis as typeof globalThis & {
  researchDbClient?: ReturnType<typeof postgres>;
  researchSqlClient?: ReturnType<typeof postgres>;
};
const client = globalForDb.researchDbClient ?? postgres(connectionString);
const rawClient = globalForDb.researchSqlClient ?? postgres(connectionString);
if (process.env.NODE_ENV !== "production") {
  globalForDb.researchDbClient = client;
  globalForDb.researchSqlClient = rawClient;
}
export const db = drizzle(client, { schema });
export const sqlClient = rawClient;
