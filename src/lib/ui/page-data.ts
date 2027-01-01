import { primaryRun } from "@/lib/research/primary-run";
import { viewFromQuery, type ReportView } from "@/lib/research/report-tabs";

/** What each page reads first. Database reads only: nothing here may ask a provider, a market-data source or a model. */
export const HOME_READS = ["/api/assets/overview", "/api/review/queue?summary=0"];
/** Report tabs that need the whole report; the others read its summary. */
export const FULL_REPORT_VIEWS: readonly ReportView[] = ["thesis", "kpis", "notebook"];

export const assetReads = (id: string) => [`/api/assets/${id}`, `/api/assets/${id}/research-runs`];
export const detailReads = (id: string) => [...assetReads(id), `/api/assets/${id}/research-cost`, `/api/assets/${id}/monitor`];
export const reportReads = (runId: string, full: boolean) => {
  const run = `/api/research-runs/${encodeURIComponent(runId)}`;
  return [run, `${run}/report${full ? "" : "?summary=1"}`];
};

/** The app's own pages. Exports, API addresses and anything else are left alone. */
const PAGE = /^\/(?:$|(?:assets|quant|screener|markets|portfolio|themes|review|settings|research\/new)(?:\/|$))/;
export const isAppPage = (pathname: string) => PAGE.test(pathname);

/** Reads worth starting when a link is about to be followed. The run and review pages are left out: they show gates, so nothing is asked for before they open. */
export function readsFor(pathname: string, search: URLSearchParams): string[] {
  if (pathname === "/" || pathname === "/assets") return HOME_READS;
  const [, id, page] = pathname.match(/^\/assets\/([\w-]+)(?:\/(\w+))?$/) ?? [];
  if (!id) return [];
  if (!page) return detailReads(id);
  if (page !== "view") return [];
  const run = search.get("run");
  return [...assetReads(id), ...(run ? reportReads(run, FULL_REPORT_VIEWS.includes(viewFromQuery(search.get("view")))) : [])];
}

/** A company page whose address names no run opens the company's primary run: known once its list of runs has arrived. */
export function readsThatFollow(pathname: string, search: URLSearchParams): { after: string; reads: (runs: unknown) => string[] } | null {
  const id = pathname.match(/^\/assets\/([\w-]+)\/view$/)?.[1];
  if (!id || search.get("run")) return null;
  const full = FULL_REPORT_VIEWS.includes(viewFromQuery(search.get("view")));
  return { after: assetReads(id)[1], reads: (runs) => { const run = Array.isArray(runs) ? primaryRun(runs) : null; return run ? reportReads(run, full) : []; } };
}
