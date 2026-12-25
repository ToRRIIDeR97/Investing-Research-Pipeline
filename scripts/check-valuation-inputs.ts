import { repairShareUnits } from "../src/lib/research/history/share-units";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { codeOnlyValuation, extractFiledFacts, type FiledFacts } from "../src/lib/research/scoring/filed-facts";
import { valuationInputChecks } from "../src/lib/research/scoring/valuation-inputs";

const DIR = resolve(process.cwd(), "evals", "fixtures");
const SEC_USER_AGENT = "ResearchOS/0.1 research-pipeline@example.com";
const cases: { id: string; cik: string; cutoff: string; known_input_failures?: Record<string, string> }[] = JSON.parse(readFileSync(resolve(process.cwd(), "evals", "eval-set.json"), "utf8")).cases;
const args = process.argv.slice(2), refresh = args.includes("--refresh"), only = args.filter((arg) => !arg.startsWith("--"));

async function main() {
  const selected = only.length ? cases.filter((item) => only.includes(item.id)) : cases;
  if (!selected.length) throw new Error("No such case. Usage: npm run eval:inputs -- [--refresh] [CASE ...]");
  let failed = 0;
  for (const item of selected) {
    const path = resolve(DIR, `${item.id}.json`);
    if (refresh) {
      const response = await fetch(`https://data.sec.gov/api/xbrl/companyfacts/CIK${item.cik}.json`, { headers: { "User-Agent": SEC_USER_AGENT } });
      if (!response.ok) throw new Error(`${item.id}: SEC answered ${response.status}`);
      mkdirSync(DIR, { recursive: true });
      const facts = extractFiledFacts(repairShareUnits(await response.json()), { case: item.id, cik: item.cik, cutoff: item.cutoff });
      const lines = Object.entries(facts.facts).map(([name, cells]) => `${JSON.stringify(name)}:${JSON.stringify(cells)}`).join(",\n");
      writeFileSync(path, `${JSON.stringify({ ...facts, facts: undefined }).slice(0, -1)},"facts":{\n${lines}\n}}\n`);
    }
    if (!existsSync(path)) { console.log(`\n${item.id}: no fixture; run with --refresh ${item.id}`); continue; }
    const fixture = JSON.parse(readFileSync(path, "utf8")) as FiledFacts, built = codeOnlyValuation(fixture);
    console.log(`\n${item.id} ${fixture.entity} (${fixture.currency}, cutoff ${fixture.cutoff}): ${built.method === "none" ? `not valued, ${built.reason}` : `${built.method} valuation`}`);
    for (const check of built.valuation ? valuationInputChecks({ valuation: built.valuation, financialInputs: built.inputs }) : []) {
      const known = check.status === "fail" ? item.known_input_failures?.[check.id] : undefined;
      if (check.status === "fail" && !known) failed += 1;
      console.log(`  ${known ? "known" : check.status.padEnd(5)} ${check.id}: ${check.detail}${known ? ` (${known})` : ""}`);
    }
  }
  if (failed) process.exitCode = 1;
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
