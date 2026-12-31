// Which extra checks apply to a company. Order matters: a mortgage REIT is a REIT before it is anything else.
export type Kind = "reit" | "bank" | "insurer" | "oil_gas" | "software" | "retail" | "industrial" | "general";

export function companyKind(sector: string | null, industry: string | null): Kind {
  const s = (sector ?? "").toLowerCase(), i = (industry ?? "").toLowerCase();
  if (/\breit\b|real estate investment trust/.test(i)) return "reit";
  if (/\bbanks?\b/.test(i) && !/investment bank/.test(i)) return "bank";
  if (/insurance(?!.*broker)/.test(i)) return "insurer";
  if (!/utilit/.test(`${s} ${i}`) && (s === "energy" || /\boil\b|\bgas\b/.test(i))) return "oil_gas";
  if (/software/.test(i)) return "software";
  if (!/consumer electronics/.test(i) && /retail|apparel|department store|discount store|grocery/.test(i)) return "retail";
  if (s === "industrials" || /machinery/.test(i)) return "industrial";
  return "general";
}

export const KIND_LABELS: Partial<Record<Kind, string>> = {
  reit: "REITs", bank: "banks", oil_gas: "oil and gas companies", software: "software companies", retail: "retailers", industrial: "industrial companies",
};
/** Balance-sheet lenders and property trusts: inventory, margins, capex and cash conversion don't mean what they do elsewhere. */
export const FINANCIAL_KINDS: Kind[] = ["bank", "insurer", "reit"];
