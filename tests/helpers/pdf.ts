// A tiny text-only PDF writer, so the PDF reader can be tested without committing anyone's annual report.
export function makePdf(pages: string[][]): Uint8Array {
  const escape = (s: string) => s.replace(/[\\()]/g, "\\$&");
  const objects: string[] = ["<< /Type /Catalog /Pages 2 0 R >>", "", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"];
  const kids: string[] = [];
  for (const lines of pages) {
    const stream = lines.map((line, i) => `BT /F1 9 Tf 40 ${800 - i * 14} Td (${escape(line)}) Tj ET`).join("\n");
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length + 2} 0 R >>`);
    kids.push(`${objects.length} 0 R`);
    objects.push(`<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`);
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${kids.length} >>`;
  let out = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = Buffer.byteLength(out, "latin1");
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(Buffer.from(out, "latin1"));
}

const header = (title: string, when: string) => [title, when, "2025 2024", "Note HK$'000 HK$'000"];

/** An invented company's annual report: a contents page, a parent-only statement, the three statements and a note. */
export function sampleReport(overrides: { totalAssets?: string; unit?: string } = {}): string[][] {
  const pages = [
    ["Contents", "Consolidated Income Statement 3", "Consolidated Balance Sheet 4", "Summary of five years 9"],
    ["Company Balance Sheet", "As at 31 December 2025", "2025 2024", "HK$'000 HK$'000", "Total assets 1 1", "Total liabilities 1 1", "Total equity 1 1", "Cash and cash equivalents 1 1"],
    [...header("Consolidated Income Statement", "For the year ended 31 December 2025"),
      "Turnover 5 1,200 1,000", "Cost of sales (700) (600)", "Gross profit 500 400", "Selling and distribution expenses (100) (90)",
      "Administrative expenses (80) (70)", "Operating profit 320 240", "Finance costs 7 (20) (10)", "Profit before taxation 300 230",
      "Income tax expense 8 (50) (30)", "Profit for the year 250 200", "Attributable to:", "Owners of the Company 240 195",
      "Non-controlling interests 10 5", "250 200", "Earnings per share (HK cents)", "- basic 9 24.0 19.5", "- diluted 9 23.5 19.0"],
    [...header("Consolidated Balance Sheet", "As at 31 December 2025"),
      "Non-current assets", "Property, plant and equipment 900 800", "Goodwill 100 100", "1,000 900", "Current assets",
      "Inventories 150 120", "Trade receivables 250 180", "Cash and cash equivalents 600 500", "1,000 800",
      `Total assets ${overrides.totalAssets ?? "2,000"} 1,700`, "Current liabilities", "Trade payables 200 180", "Bank borrowings 100 90", "300 270",
      "Non-current liabilities", "Bank borrowings 400 330", "400 330", "Total liabilities 700 600", "Equity",
      "Equity attributable to owners of the Company 1,250 1,060", "Non-controlling interests 50 40", "Total equity 1,300 1,100"],
    [...header("Consolidated Statement of Cash Flows", "For the year ended 31 December 2025"),
      "Cash flows from operating activities", "Net cash generated from operating activities 380 310", "Cash flows from investing activities",
      "Purchase of property, plant and equipment (150) (120)", "Proceeds from disposals 5 -", "Cash flows from financing activities",
      "Dividends paid to owners of the Company (90) (80)", "Dividends paid to non-controlling interests (3) (2)"],
    ["Notes to the Consolidated Balance Sheet", "2025 2024", "HK$'000 HK$'000", "Total assets 9 9", "Total liabilities 9 9", "Total equity 9 9", "Goodwill 9 9"],
  ];
  return overrides.unit ? pages.map((p) => p.map((l) => l.replace(/HK\$'000/g, overrides.unit!))) : pages;
}
