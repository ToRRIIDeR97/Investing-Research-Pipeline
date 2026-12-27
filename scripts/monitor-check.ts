import postgres from "postgres";
import { existsSync, readFileSync } from "node:fs";
import { checkAlerts } from "../src/lib/alerts/store";
import { runMonitorCheck } from "../src/lib/research/monitoring/monitor-check";

function loadDatabaseUrl() {
  if (process.env.DATABASE_URL || !existsSync(".env.local")) return;
  const line = readFileSync(".env.local", "utf8").split(/\r?\n/).find(l => /^DATABASE_URL=/.test(l.trim()));
  if (line) process.env.DATABASE_URL = line.trim().slice("DATABASE_URL=".length).replace(/^['"]|['"]$/g, "");
}

async function main() {
  loadDatabaseUrl();
  if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL or add it to .env.local");
  const slugs = process.argv.slice(2).filter(arg => /^[a-z0-9-]+$/.test(arg));
  const sql = postgres(process.env.DATABASE_URL, { max: 2 });
  try {
    const results = await runMonitorCheck(sql, { slugs });
    if (!results.length) console.log("No asset has a completed run to check.");
    for (const r of results) {
      console.log(`${r.slug}: ${r.status}${r.filings.length ? ` (${r.filings.length} new filing${r.filings.length === 1 ? "" : "s"})` : ""}`);
      for (const reason of r.reasons) console.log(`  - ${reason}`);
      for (const k of r.kpis) console.log(`  ${k.status.padEnd(13)} ${k.kpi}: ${k.reason}`);
    }
    // Price and screener alerts: free to check, and a failure here doesn't undo the monitoring above.
    try {
      const alerts = await checkAlerts(sql);
      console.log(`Alerts: ${alerts.checked} checked, ${alerts.triggered} went off.`);
    } catch (error) {
      console.error(`Alerts could not be checked: ${error instanceof Error ? error.message : error}`);
      process.exitCode = 1;
    }
  } finally {
    await sql.end();
  }
}

main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
