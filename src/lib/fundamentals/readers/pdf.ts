// Runs the PDF statement parser and puts its output into the shared statement shape.
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { parserEnv } from "@/lib/parser-env";
import { CANONICAL_CODES, type CanonicalCode, type FundamentalValue } from "../contracts";
import { ANNUAL_LIMIT, periodsFrom, type Statements } from "../periods";
import type { BalanceTotals } from "./checks";

export const MAX_PDF_BYTES = 40 * 1024 * 1024;
const TIMEOUT_MS = 170_000;

const parsed = z.union([
  z.object({ error: z.string().max(300) }),
  z.object({
    currency: z.string().regex(/^[A-Z]{3}$/),
    periods: z.array(z.object({
      period_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      values: z.record(z.string(), z.object({ value: z.number(), label: z.string().max(400), page: z.number().int() })),
      total_equity: z.number().nullable(),
    })).max(10),
    pages: z.record(z.string(), z.array(z.number().int())),
  }),
]);

export type PdfRead = { statements: Statements; totals: BalanceTotals; pages: Record<string, number[]> } | { rejected: string };

export function pdfStatements(output: unknown, accession: string | null): PdfRead {
  const data = parsed.parse(output);
  if ("error" in data) return { rejected: data.error };
  const values = new Map<string, Partial<Record<CanonicalCode, FundamentalValue>>>(), totals: BalanceTotals = {};
  for (const period of data.periods) {
    totals[period.period_end] = { total_equity: period.total_equity };
    values.set(period.period_end, Object.fromEntries(CANONICAL_CODES.flatMap((code) => {
      const item = period.values[code];
      return item ? [[code, { value: item.value, origin: "report_pdf", concept: `pdf:p${item.page} ${item.label}`, accession } satisfies FundamentalValue]] : [];
    })));
  }
  return { statements: { currency: data.currency, annual: periodsFrom(values, values.keys(), ANNUAL_LIMIT, "report_pdf"), quarterly: [] }, totals, pages: data.pages };
}

/** The file is written to a private temporary folder, read by a separate process with a time limit, and removed. */
export async function readPdf(bytes: Uint8Array, accession: string | null = null): Promise<PdfRead> {
  if (bytes.byteLength > MAX_PDF_BYTES) return { rejected: "The PDF is larger than 40 MB." };
  const folder = await mkdtemp(join(tmpdir(), "statement-pdf-"));
  try {
    const file = join(folder, "report.pdf");
    await writeFile(file, bytes);
    const script = join(process.cwd(), "python", "parsers", "statement_pdf.py");
    const { stdout } = await promisify(execFile)("python3", [script, file], { env: parserEnv(), timeout: TIMEOUT_MS, maxBuffer: 5_000_000, encoding: "utf-8", killSignal: "SIGKILL" });
    return pdfStatements(JSON.parse(stdout), accession);
  } catch (error) {
    return { rejected: (error as { killed?: boolean }).killed ? "Reading the PDF took too long." : "The PDF reader couldn’t run. It needs Python with pdfplumber installed." };
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
