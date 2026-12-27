// Brazil: company KPIs from the results documents on CVM.
import type { KpiReader } from "./index";

export const cvmKpis: KpiReader = {
  source: "cvm-kpis-1",
  from: "CVM",
  codeOf: () => null,
  list: async () => [],
  read: async () => { throw new Error("Not built yet."); },
};
