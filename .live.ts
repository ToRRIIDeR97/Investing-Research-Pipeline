import { loadFundamentals } from "@/lib/fundamentals/load";
import { value } from "@/lib/fundamentals/contracts";
async function main() {
  for (const s of process.argv.slice(2)) {
    const t = Date.now();
    try {
      const f = await loadFundamentals(s);
      console.log(`\n== ${s} ${f.name} | ${f.sector} / ${f.industry} | ${f.currency} | ${f.primary_origin} | ${Date.now() - t}ms`);
      console.log(f.identity.status, f.identity.filing_source, f.identity.entity_id, f.identity.reason);
      for (const a of f.attempts) console.log("  attempt", a.origin, a.filing_source, a.status, a.reason);
      for (const p of f.annual.slice(0, 3)) console.log(" ", p.period_end, ["revenue","net_income","operating_cash_flow","free_cash_flow","total_debt","total_assets","diluted_eps","diluted_shares","shares_outstanding","net_interest_income"].map((c) => `${c}=${value(p, c as never)}${p.values[c as never] && (p.values[c as never] as any).origin === "yahoo" && f.primary_origin !== "yahoo" ? "(Y)" : ""}`).join(" "));
      console.log("  annual", f.annual.length, "quarterly", f.quarterly.length, "missing newest:", ["gross_profit","accounts_receivable","inventory","depreciation_amortization","interest_expense","total_current_assets","dividends_paid","share_based_compensation","provision_for_credit_losses","retained_earnings"].filter((c) => value(f.annual[0], c as never) === null).join(","));
      console.log("  q", f.quarterly.slice(0, 5).map((p) => `${p.period_end}:${value(p, "revenue")}/${value(p, "operating_cash_flow")}`).join(" "));
    } catch (e) { console.log(s, "ERROR", (e as any).code, (e as Error).message, JSON.stringify((e as any).attempts)); }
  }
}
main();
