// Hong Kong: company KPIs from the results documents on HKEXnews.
import type { KpiReader } from "./index";

export const hkexKpis: KpiReader = {
  source: "hkex-kpis-1",
  from: "HKEXnews",
  codeOf: () => null,
  list: async () => [],
  read: async () => { throw new Error("Not built yet."); },
};
