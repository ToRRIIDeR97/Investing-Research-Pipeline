// Lays out a results PDF as tables and text for the KPI reader. The file is read by a separate process with a time limit.
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { parserEnv } from "@/lib/parser-env";
import type { ReadDocument } from "@/lib/research/history/kpi-tables";

const MAX_BYTES = 40 * 1024 * 1024, TIMEOUT_MS = 140_000;
const output = z.union([
  z.object({ error: z.string().max(300) }),
  z.object({
    pages: z.number().int(), read: z.number().int(), text: z.array(z.string().max(3000)),
    tables: z.array(z.object({ page: z.number().int(), before: z.string().max(400), rows: z.array(z.array(z.object({ text: z.string().max(400), from: z.number().int().min(0), to: z.number().int() }))).max(400) })),
  }),
]);

/** `pages` is a Python pattern: only pages whose text matches it are laid out, which keeps long reports quick. */
export async function layOutPdf(bytes: Uint8Array, pages?: string): Promise<ReadDocument> {
  if (bytes.byteLength > MAX_BYTES) throw new Error("The PDF is larger than 40 MB.");
  const folder = await mkdtemp(join(tmpdir(), "kpi-pdf-"));
  try {
    const file = join(folder, "report.pdf");
    await writeFile(file, bytes);
    const script = join(process.cwd(), "python", "parsers", "kpi_pdf.py");
    const { stdout } = await promisify(execFile)("python3", [script, file, ...(pages ? [pages] : [])], { env: parserEnv(), timeout: TIMEOUT_MS, maxBuffer: 60_000_000, encoding: "utf-8", killSignal: "SIGKILL" });
    const read = output.parse(JSON.parse(stdout));
    if ("error" in read) throw new Error(read.error);
    return { tables: read.tables.map(({ before, rows }) => ({ before, rows })), text: read.text };
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
