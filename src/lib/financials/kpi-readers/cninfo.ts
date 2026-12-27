// Mainland China: company KPIs from the results documents on CNINFO.
import type { KpiReader } from "./index";

export const cninfoKpis: KpiReader = {
  source: "cninfo-kpis-1",
  from: "CNINFO",
  codeOf: () => null,
  list: async () => [],
  read: async () => { throw new Error("Not built yet."); },
};
