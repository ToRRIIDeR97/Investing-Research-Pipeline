export const ASSET_CLASSES = ["Equity", "ETF", "Bond", "Fund", "Crypto", "Cash", "Other"] as const;
export type AssetClass = (typeof ASSET_CLASSES)[number];
export const REPORTING_CURRENCIES = ["SGD", "USD", "EUR", "GBP", "AUD", "MYR", "HKD", "CAD", "CHF", "IDR", "JPY", "CNY", "INR", "KRW", "TWD"] as const;
export type ReportingCurrency = (typeof REPORTING_CURRENCIES)[number];
export const MAX_HOLDINGS = 500;

/** Amounts are decimal strings; null means unknown. */
export type Holding = {
  id: string; symbol: string; name: string; broker: string; currency: string; asset_class: string;
  quantity: string; unit_cost: string | null; manual_price: string | null; priced_on: string | null;
};
export const HOLDING_FIELDS = ["symbol", "name", "broker", "currency", "asset_class", "quantity", "unit_cost", "manual_price", "priced_on"] as const;

export type Change = { before: Holding | null; after: Holding | null };
export const positionKey = (h: { symbol: string; broker: string; currency: string }) => JSON.stringify([h.symbol, h.broker, h.currency]);
