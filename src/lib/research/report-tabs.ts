export type ReportView = "memo" | "overview" | "evidence" | "metrics" | "valuation" | "workbench" | "thesis" | "financials" | "kpis" | "notebook" | "backtests" | "sources" | "runs";

export interface ReportTab { key: "overview" | "memo" | "model" | "financials" | "audit"; label: string; views: readonly ReportView[]; onePage?: boolean }

export const REPORT_TABS: readonly ReportTab[] = [
  { key: "overview", label: "Overview", views: ["overview"] },
  { key: "memo", label: "Memo", views: ["memo"] },
  { key: "model", label: "Model", views: ["valuation", "workbench"], onePage: true },
  { key: "financials", label: "Financials", views: ["financials", "kpis", "metrics"] },
  { key: "audit", label: "Audit", views: ["thesis", "evidence", "sources", "backtests", "runs"] },
];

export const VIEW_LABELS: Record<ReportView, string> = {
  memo: "Memo", overview: "Overview", thesis: "Report", evidence: "Evidence", sources: "Sources", backtests: "Backtests", runs: "Run history",
  valuation: "Valuation", workbench: "Workbench", financials: "Statements", kpis: "KPIs", metrics: "Metrics", notebook: "Notebook",
};

const KNOWN: readonly ReportView[] = ["memo", "overview", "evidence", "metrics", "valuation", "workbench", "thesis", "financials", "kpis", "notebook", "backtests", "sources", "runs"];

export function viewFromQuery(value: string | null | undefined): ReportView {
  if (!value) return "overview";
  if (value === "report") return "thesis";
  return (KNOWN as readonly string[]).includes(value) ? value as ReportView : "overview";
}

export const viewQuery = (view: ReportView) => view === "thesis" ? "report" : view;

export const tabOf = (view: ReportView): ReportTab | null => REPORT_TABS.find((tab) => tab.views.includes(view)) ?? null;
