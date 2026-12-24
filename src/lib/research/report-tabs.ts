export type ReportView = "memo" | "overview" | "evidence" | "metrics" | "valuation" | "workbench" | "thesis" | "financials" | "kpis" | "notebook" | "backtests" | "sources" | "runs";

export interface ReportTab { key: "research" | "financials" | "valuation" | "sources"; label: string; views: readonly ReportView[] }

export const REPORT_TABS: readonly ReportTab[] = [
  { key: "research", label: "Research", views: ["memo", "overview", "thesis"] },
  { key: "financials", label: "Financials", views: ["financials", "kpis"] },
  { key: "valuation", label: "Valuation", views: ["valuation", "workbench"] },
  { key: "sources", label: "Sources", views: ["sources", "evidence", "metrics", "backtests", "runs"] },
];

export const VIEW_LABELS: Record<ReportView, string> = {
  memo: "Research", overview: "Research", thesis: "Full report", evidence: "Sources", sources: "Sources", backtests: "Sources", runs: "Sources",
  valuation: "Valuation", workbench: "Valuation", financials: "Financials", kpis: "Company measures", metrics: "Sources", notebook: "Notebook",
};

const KNOWN: readonly ReportView[] = ["memo", "overview", "evidence", "metrics", "valuation", "workbench", "thesis", "financials", "kpis", "notebook", "backtests", "sources", "runs"];

export function viewFromQuery(value: string | null | undefined): ReportView {
  if (!value) return "memo";
  if (value === "report") return "thesis";
  return (KNOWN as readonly string[]).includes(value) ? value as ReportView : "memo";
}

export const viewQuery = (view: ReportView) => view === "thesis" ? "report" : view;

export const tabOf = (view: ReportView): ReportTab | null => REPORT_TABS.find((tab) => tab.views.includes(view)) ?? null;
