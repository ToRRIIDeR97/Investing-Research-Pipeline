// Mainland China: company KPIs from the annual, half-year and quarterly reports on CNINFO.
import { politeBytes } from "@/lib/fundamentals/readers/polite";
import { layOutPdf } from "../kpi-pdf";
import { listReports } from "./cninfo-filings";
import { cninfoFacts, type Business, type Report } from "./cninfo-tables";
import { PAGES } from "./cninfo-terms";
import type { KpiReader, ListedFiling } from "./index";

/** A-share companies all end their year on 31 December, so the period's end says which report it is. */
export function reportOf(filing: ListedFiling): Report {
  const end = filing.reported ?? "";
  if (!/^20\d\d-(03-31|06-30|09-30|12-31)$/.test(end)) throw new Error("The report's period isn't known.");
  return { end, span: end.endsWith("12-31") ? 12 : end.endsWith("06-30") ? 6 : 3 };
}

/** The listing's title starts with the company's short name, which says whether it is a bank or an insurer. */
export const businessOf = (title: string): Business => {
  const name = title.split(":")[0];
  return /银行|农商/.test(name) ? "bank" : /平安|太保|人保/.test(name) ? "insurance group" : /人寿|保险|新华/.test(name) ? "insurer" : null;
};

export const cninfoKpis: KpiReader = {
  source: "cninfo-kpis-1",
  from: "CNINFO",
  codeOf: (symbol) => /^(\d{6})\.(?:SS|SZ)$/.exec(symbol)?.[1] ?? null,
  list: listReports,
  async read(filing, _context, deps) {
    const url = new URL(filing.url);
    if (url.origin !== "https://static.cninfo.com.cn" || !url.pathname.startsWith("/finalpage/")) throw new Error("Not a CNINFO filing address.");
    const report = reportOf(filing);
    const document = await layOutPdf(await politeBytes(filing.url, { fetchImpl: deps.fetchImpl }), PAGES);
    return { filed: filing.filed, facts: cninfoFacts(document, businessOf(filing.title), report) };
  },
};
