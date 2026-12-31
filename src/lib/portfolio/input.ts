import { z } from "zod";
import { normalizeSymbol } from "@/lib/market-data/providers/yahoo-series";
import { canonical, parseDecimal } from "./decimal";
import { ASSET_CLASSES } from "./types";

const clean = (max: number) => z.string().transform((s) => s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()).pipe(z.string().max(max));
export const amount = z.string().max(24).transform((s) => s.trim()).refine((s) => parseDecimal(s) !== null, "Use a number with up to 8 decimal places, without commas.").transform((s) => canonical(s)!);
const optionalAmount = z.union([amount, z.literal(""), z.null()]).optional().transform((v) => v || null);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d), "Not a real date.")
  .refine((d) => Date.parse(d) <= Date.now() + 86_400_000, "The price date can’t be in the future.");

export const holdingFields = {
  symbol: z.string().max(30).transform((s, ctx) => {
    const symbol = normalizeSymbol(s);
    if (!symbol) { ctx.addIssue({ code: "custom", message: "Use the symbol as Yahoo Finance writes it." }); return z.NEVER; }
    return symbol;
  }),
  name: clean(120),
  broker: clean(80),
  currency: z.string().transform((s) => s.trim().toUpperCase()).pipe(z.string().regex(/^[A-Z]{3}$/, "Use a three-letter currency code.")),
  asset_class: z.enum(ASSET_CLASSES),
  quantity: amount.refine((s) => s !== "0", "Quantity must be more than zero."),
  unit_cost: optionalAmount,
  manual_price: optionalAmount,
  priced_on: z.union([day, z.literal(""), z.null()]).optional().transform((v) => v || null),
};

export const holdingInput = z.object({
  ...holdingFields,
  name: holdingFields.name.optional().default(""),
  broker: holdingFields.broker.optional().default(""),
  asset_class: holdingFields.asset_class.optional().default("Equity"),
}).transform((h) => ({
  ...h,
  name: h.name || h.symbol,
  priced_on: h.manual_price === null ? null : h.priced_on ?? new Date().toISOString().slice(0, 10),
}));
export type HoldingInput = z.infer<typeof holdingInput>;
