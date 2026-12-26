import { resolvesInArtifacts } from "../moat/validation";
import { FINANCIAL_STATEMENTS } from "./contracts";
import type { StatementLines } from "./statement-lines";

type Row = Record<string, any>;
export interface SupportContext { artifacts: Row; claimIds: ReadonlySet<string> }

export function supportContext(analytics: Row | null, lines: StatementLines, claimIds: Iterable<string>): SupportContext {
  return { claimIds: new Set(claimIds), artifacts: {
    ...(analytics ? { financial_analytics: analytics } : {}),
    statement_lines: Object.fromEntries(FINANCIAL_STATEMENTS.map((statement) => [statement, Object.fromEntries(lines[statement].rows.map((row) => [String(row[0]), true]))])),
  } };
}

export function dataPathResolves(path: string, artifacts: Row): boolean {
  const clean = path.trim();
  if (!clean.includes(".")) return false;
  if (resolvesInArtifacts(clean, artifacts)) return true;
  const at = clean.lastIndexOf(".");
  const parent = clean.slice(0, at), column = clean.slice(at + 1);
  if (!resolvesInArtifacts(`${parent}.columns`, artifacts)) return false;
  const table = parent.split(".").reduce<any>((node, key) => node?.[key], artifacts);
  if (table.columns.includes(column)) return true;
  const metric = table.columns.indexOf("metric");
  return metric >= 0 && table.rows.some((row: unknown[]) => row[metric] === column);
}

const supported = (item: Row, context: SupportContext) => ({ ...item,
  data_paths: (item.data_paths ?? []).filter((path: string) => dataPathResolves(path, context.artifacts)),
  supporting_claim_ids: (item.supporting_claim_ids ?? []).filter((id: string) => context.claimIds.has(id)) });

const LISTS = ["findings", "one_offs", "checks", "forecast_inputs"] as const;

export function keepResolvedSupport(value: Row, context: SupportContext): Row {
  return Object.fromEntries(Object.entries(value).map(([key, artifact]) => {
    if (!artifact || typeof artifact !== "object") return [key, artifact];
    const cleaned = { ...artifact } as Row;
    for (const list of LISTS) if (Array.isArray(cleaned[list])) cleaned[list] = cleaned[list].map((item: Row) => supported(item, context));
    return [key, cleaned];
  }));
}

export function unsupportedErrors(value: Row): { path: string; message: string }[] {
  return Object.entries(value).flatMap(([key, artifact]) => LISTS.flatMap((list) => (Array.isArray(artifact?.[list]) ? artifact[list] as Row[] : []).flatMap((item, i) =>
    item.data_paths?.length || item.supporting_claim_ids?.length ? []
      : [{ path: `${key}.${list}.${i}`, message: "No data_paths entry resolves in statement_lines or financial_analytics and no supporting_claim_ids entry is in evidence_claims. Cite stored data or remove the item." }])));
}
