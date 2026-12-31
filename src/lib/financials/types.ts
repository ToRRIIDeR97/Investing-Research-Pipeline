import type { FilingSource, FundamentalsOrigin, SourceAttempt } from "@/lib/fundamentals/contracts";

export type SectionKey = "income" | "balance" | "cash" | "segments" | "kpis";
export type RowUnit = "money" | "perShare" | "shares" | "count" | "number" | "pct";
export type Series = (number | null)[];

export type StatementRow = {
  key: string;
  label: string;
  total: boolean;
  unit: RowUnit;
  flow: boolean;
  heading?: string;
};

export type FinancialsData = {
  ticker: string;
  name: string;
  currency: string;
  template: "company" | "bank";
  annual: string[];
  quarters: string[];
  annualEnds: string[];
  quarterEnds: string[];
  sections: Record<SectionKey, StatementRow[]>;
  a: Record<string, Series>;
  q: Record<string, Series>;
  priceA: Series;
  priceQ: Series;
  price: { value: number; day: string } | null;
  priceNote: string | null;
  notes: string[];
  filingsUrl: string | null;
  /** Which source the statements came from, for the source note. */
  source?: { origin: FundamentalsOrigin; filingSource: FilingSource | null; asOf: string | null; attempts: SourceAttempt[] };
};

export type SegmentsData = {
  rows: StatementRow[];
  a: Record<string, Record<string, number>>;
  q: Record<string, Record<string, number>>;
  note: string | null;
  /** What couldn’t be read and what to do about it. */
  limits?: string[];
};
