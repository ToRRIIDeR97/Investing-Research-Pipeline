// The only place that knows Yahoo suffixes and which filing parser covers them.
import type { FilingSource } from "./contracts";

export type ExchangeInfo = {
  suffix: string | null;
  mic: string | null;
  country: string;
  place: string;
  /** Filing parsers to try, in order. Empty: no parser covers the exchange. */
  sources: FilingSource[];
};

const listed = (mic: string | null, country: string, place: string, ...sources: FilingSource[]) => ({ mic, country, place, sources });
const esef = (mic: string, country: string, place: string) => listed(mic, country, place, "esef");

const BY_SUFFIX: Record<string, Omit<ExchangeInfo, "suffix">> = {
  T: listed("XTKS", "JP", "Japan", "edinet"),
  KS: listed("XKRX", "KR", "South Korea", "dart"), KQ: listed("XKOS", "KR", "South Korea", "dart"),
  NS: listed("XNSE", "IN", "India", "nse", "mca"), BO: listed("XBOM", "IN", "India", "nse", "mca"),
  SI: listed("XSES", "SG", "Singapore", "acra"),
  L: esef("XLON", "GB", "the United Kingdom"), DE: esef("XETR", "DE", "Germany"), F: esef("XFRA", "DE", "Germany"),
  PA: esef("XPAR", "FR", "France"), AS: esef("XAMS", "NL", "the Netherlands"), BR: esef("XBRU", "BE", "Belgium"),
  MI: esef("XMIL", "IT", "Italy"), MC: esef("XMAD", "ES", "Spain"), LS: esef("XLIS", "PT", "Portugal"),
  ST: esef("XSTO", "SE", "Sweden"), CO: esef("XCSE", "DK", "Denmark"), HE: esef("XHEL", "FI", "Finland"),
  OL: esef("XOSL", "NO", "Norway"), VI: esef("XWBO", "AT", "Austria"), IR: esef("XDUB", "IE", "Ireland"),
  AT: esef("XATH", "GR", "Greece"), WA: esef("XWAR", "PL", "Poland"), PR: esef("XPRA", "CZ", "the Czech Republic"),
  BD: esef("XBUD", "HU", "Hungary"),
  HK: listed("XHKG", "HK", "Hong Kong"), SS: listed("XSHG", "CN", "mainland China"), SZ: listed("XSHE", "CN", "mainland China"),
  TW: listed("XTAI", "TW", "Taiwan"), TWO: listed("ROCO", "TW", "Taiwan"), TO: listed("XTSE", "CA", "Canada"),
  V: listed("XTSX", "CA", "Canada"), AX: listed("XASX", "AU", "Australia"), NZ: listed("XNZE", "NZ", "New Zealand"),
  SW: listed("XSWX", "CH", "Switzerland"), JK: listed("XIDX", "ID", "Indonesia"), KL: listed("XKLS", "MY", "Malaysia"),
  BK: listed("XBKK", "TH", "Thailand"), SA: listed("BVMF", "BR", "Brazil"), MX: listed("XMEX", "MX", "Mexico"),
};

export const EXCHANGE_SUFFIXES: readonly string[] = Object.keys(BY_SUFFIX);

export function suffixOf(symbol: string): string | null {
  const m = /\.([A-Z]{1,3})$/.exec(symbol.trim().toUpperCase());
  return m ? m[1] : null;
}

/** A symbol without a suffix is a US listing (class shares use "-", e.g. BRK-B). */
export function exchangeFor(symbol: string): ExchangeInfo {
  const suffix = suffixOf(symbol);
  if (!suffix) return { suffix: null, mic: null, country: "US", place: "the United States", sources: ["sec"] };
  const known = BY_SUFFIX[suffix];
  return known ? { suffix, ...known } : { suffix, mic: null, country: "", place: "this exchange", sources: [] };
}

/** The exchange's own code, e.g. "7203" for 7203.T. */
export function localCode(symbol: string): string {
  return symbol.trim().toUpperCase().replace(/\.[A-Z]{1,3}$/, "");
}
