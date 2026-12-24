import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { schema } from "./schemas";

type Sql = ReturnType<typeof postgres>;
export type PipelineDb = PostgresJsDatabase<typeof schema> & { $client: Sql };

let pool: Sql | undefined;
let drizzlePool: PipelineDb | undefined;

export function pipelineSql(): Sql {
  pool ??= postgres(process.env.DATABASE_URL!, { idle_timeout: 2 });
  return pool;
}

export function pipelineDb(): PipelineDb {
  drizzlePool ??= drizzle(postgres(process.env.DATABASE_URL!, { idle_timeout: 2 }), { schema }) as PipelineDb;
  return drizzlePool;
}

export function jsonbText(value: unknown): string {
  return JSON.stringify(value ?? null, (_key, v) => (typeof v === "string" && v.includes("\u0000") ? v.replaceAll("\u0000", "") : v));
}
