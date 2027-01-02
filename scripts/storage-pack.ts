import postgres from "postgres";
import { existsSync, readFileSync } from "node:fs";
import { applyTaskPacks, planTaskPacks, unpackTasks, vacuumTables } from "../src/lib/maintenance/task-packs";
import { liveWorkerIds } from "../src/lib/maintenance/research-store";

function databaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const line = existsSync(".env.local") ? readFileSync(".env.local", "utf8").split(/\r?\n/).find((l) => /^\s*DATABASE_URL=/.test(l)) : undefined;
  if (!line) throw new Error("DATABASE_URL is not set");
  return line.trim().slice("DATABASE_URL=".length).trim().replace(/^['"]|['"]$/g, "");
}

function option(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(name);
const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

async function main() {
  const apply = flag("--apply");
  const minAgeDays = Number(option("--min-age-days") ?? 7);
  if (!Number.isFinite(minAgeDays) || minAgeDays < 0) throw new Error("--min-age-days must be a number of days");
  const minAgeMs = minAgeDays * 86_400_000;
  const sql = postgres(databaseUrl(), { max: 1, onnotice: () => {} });
  const refuseWhileWorking = async () => {
    const workers = await liveWorkerIds(sql);
    if (workers.length) throw new Error(`Refusing to apply: research worker ${workers.join(", ")} is polling this database. Stop it first.`);
  };
  try {
    if (flag("--unpack")) {
      const [{ n }] = await sql`SELECT count(*)::int AS n FROM research_tasks WHERE input_json ? '$packed'`;
      console.log(`${apply ? "APPLY" : "DRY RUN"}: ${n} packed task inputs to put back.`);
      if (!apply) { console.log("Nothing changed. Re-run with --apply to restore them."); return; }
      await refuseWhileWorking();
      console.log(`Restored ${await unpackTasks(sql)} task inputs.`);
    } else {
      const plan = await planTaskPacks(sql, { minAgeMs });
      console.log(`${apply ? "APPLY" : "DRY RUN"}: inputs of ${plan.reduce((n, run) => n + run.tasks, 0)} tasks in ${plan.length} finished runs ` +
        `(${mb(plan.reduce((n, run) => n + run.storedBytes, 0))} stored), untouched for ${minAgeDays} days.`);
      if (!apply) { console.log("Nothing changed. Re-run with --apply to pack them, and --vacuum to return the space to the disk."); return; }
      await refuseWhileWorking();
      const result = await applyTaskPacks(sql, plan, { minAgeMs });
      console.log(`Packed ${result.tasks} task inputs of ${result.runs} runs: ${mb(result.before)} → ${mb(result.after)}.`);
      for (const f of result.failed) console.log(`  left as it was: run ${f.runId}: ${f.error}`);
      if (result.failed.length) process.exitCode = 1;
    }
    if (!flag("--vacuum")) { console.log("Postgres reuses the freed space. Add --vacuum to return it to the disk (locks two tables while it runs)."); return; }
    await refuseWhileWorking();
    for (const t of await vacuumTables(sql)) console.log(`Rewrote ${t.table}: ${mb(t.before)} → ${mb(t.after)}.`);
  } finally { await sql.end(); }
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
