// Reads new files from the filings inbox: <FILINGS_INBOX_DIR>/<YAHOO_SYMBOL>/*.zip|*.xbrl|*.xml|*.html
import { loadEnvConfig } from "@next/env";

async function main() {
  loadEnvConfig(process.cwd());
  const { pipelineSql } = await import("../src/db/pipeline-sql");
  const { importInbox, inboxDir } = await import("../src/lib/fundamentals/readers/inbox");
  const sql = pipelineSql();
  try {
    const results = await importInbox(sql);
    if (!results.length) console.log(`No files in ${inboxDir()}.`);
    for (const r of results) console.log(`${r.symbol}/${r.file}: ${r.status}. ${r.detail}`);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
