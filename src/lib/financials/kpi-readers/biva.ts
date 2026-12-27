// Mexico: company KPIs from the results documents on BIVA.
import type { KpiReader } from "./index";

export const bivaKpis: KpiReader = {
  source: "biva-kpis-1",
  from: "BIVA",
  codeOf: () => null,
  list: async () => [],
  read: async () => { throw new Error("Not built yet."); },
};
