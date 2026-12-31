// A leading digit (7203.T, 005930.KS, 0700.HK) is only a ticker with an exchange suffix; suffixed symbols run longer.
export const TICKER_PATTERN = /^(?:[A-Z][A-Z0-9.-]{0,9}|[A-Z0-9][A-Z0-9-]{0,9}\.[A-Z]{1,3})$/;
