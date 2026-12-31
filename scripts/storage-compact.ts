import { join, resolve } from "path";
import { applyCompaction, planCompaction } from "../src/lib/maintenance/storage-compact";

function option(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] : undefined;
}
const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

async function main() {
  const apply = process.argv.includes("--apply");
  const minAgeDays = Number(option("--min-age-days") ?? 7);
  if (!Number.isFinite(minAgeDays) || minAgeDays < 0) throw new Error("--min-age-days must be a number of days");
  const expand = process.argv.includes("--expand");
  const root = resolve(option("--storage") ?? "storage");
  const plan = await planCompaction([join(root, "sources"), join(root, "parses")], { minAgeMs: minAgeDays * 86_400_000, recompress: process.argv.includes("--recompress"), expand });
  console.log(`${apply ? "APPLY" : "DRY RUN"}: ${plan.candidates.length} files (${mb(plan.bytes)}) to ${expand ? "write back uncompressed" : "compress with brotli"} in ${root}; ${plan.done} already are; ${plan.tooNew} newer than ${minAgeDays} days kept; ${plan.skipped} small or binary skipped.`);
  if (!apply) { console.log("Nothing changed. Re-run with --apply to rewrite them."); return; }
  const result = await applyCompaction(plan, { expand });
  console.log(`${expand ? "Expanded" : "Compressed"} ${result.files} files: ${mb(result.before)} → ${mb(result.after)}.`);
  if (result.failed.length) console.log(`Left alone (copy did not round-trip, or the file changed): ${result.failed.length}\n  ${result.failed.slice(0, 10).join("\n  ")}`);
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
