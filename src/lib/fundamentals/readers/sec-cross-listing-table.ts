// Large companies in Brazil, India, Japan, South Korea and the UK that file annual reports with the SEC.
// Home code -> SEC company. Needed because the SEC often writes the name differently, or gives no country.
//
// How each row was checked (2026-12-27): the CIK was taken from the SEC's company_tickers.json by the US symbol,
// then the cover page (R1.htm) of the company's newest 10-K/20-F/40-F was read. Its registrant name is the company
// named here, and its country of incorporation (EDGAR code D5 Brazil, K7 India, M0 Japan, M5 South Korea,
// X0 United Kingdom) and address country are the market's. Exceptions on the covers:
//   WPP: incorporated in Jersey (Y9), address GB.      SMFG: code typed "MO" for "M0", address JP.
//   Prudential: incorporated X0, address Hong Kong.    ICICI Bank: cover of the 20-F filed 2025-07-25, since the
//   2026 one has no XBRL cover.
// Only add a row after the same check. Companies that stopped filing are left out.

/** `mark` must appear in the company's name at home, so a code that passes to another company links nothing. */
export type TableRow = { cik: number; mark: string };
const row = (cik: number, mark: string): TableRow => ({ cik, mark });

const brazil: Record<string, TableRow> = {
  // The four letters of a B3 code name the company; the digits after them name the share class.
  VALE: row(917851, "vale"), PETR: row(1119639, "petrobras|petroleo brasileiro"), ITUB: row(1132597, "itau unibanco"),
  BBDC: row(1160330, "bradesco"), SANB: row(1471055, "santander brasil"), ABEV: row(1565025, "ambev"), GGBR: row(1073404, "gerdau"),
  CSNA: row(1049659, "siderurgica nacional|csn"), SUZB: row(909327, "suzano"), EMBJ: row(1355444, "embraer"), EMBR: row(1355444, "embraer"),
  VIVT: row(1066119, "telefonica brasil"), TIMS: row(1826168, "tim"), CMIG: row(1157557, "cemig|energetica de minas gerais"),
  SBSP: row(1170858, "sabesp|saneamento basico do estado de sao paulo"), UGPA: row(1094972, "ultrapar"), BRKM: row(1071438, "braskem"),
  AXIA: row(1439124, "axia|eletrobras"), ELET: row(1439124, "axia|eletrobras|centrais eletricas brasileiras"),
  CSAN: row(1430162, "cosan"), AZUL: row(1432364, "azul"),
};

const india: Record<string, TableRow> = {
  INFY: row(1067491, "infosys"), WIPRO: row(1123799, "wipro"), HDFCBANK: row(1144967, "hdfc bank"),
  ICICIBANK: row(1103838, "icici bank"), DRREDDY: row(1135951, "dr reddys"),
};

const japan: Record<string, TableRow> = {
  "7203": row(1094517, "toyota motor"), "6758": row(313838, "sony"), "7267": row(715153, "honda motor"),
  "8306": row(67088, "mitsubishi ufj"), "8316": row(1022837, "sumitomo mitsui financial"), "8411": row(1335730, "mizuho financial"),
  "8604": row(1163653, "nomura"), "4502": row(1395064, "takeda"), "8591": row(1070304, "orix"),
};

const korea: Record<string, TableRow> = {
  "105560": row(1445930, "kb financial"), "055550": row(1263043, "shinhan"), "316140": row(1264136, "woori financial"),
  "005490": row(889132, "posco"), "015760": row(887225, "korea electric power|kepco"), "017670": row(1015650, "sk telecom"),
  "030200": row(892450, "kt"), "034220": row(1290109, "lg display"),
};

const britain: Record<string, TableRow> = {
  HSBA: row(1089113, "hsbc"), BP: row(313807, "bp"), SHEL: row(1306965, "shell"), AZN: row(901832, "astrazeneca"),
  GSK: row(1131399, "gsk|glaxosmithkline"), ULVR: row(217410, "unilever"), DGE: row(835403, "diageo"),
  BATS: row(1303523, "british american tobacco"), BARC: row(312069, "barclays"), LLOY: row(1160106, "lloyds banking"),
  NWG: row(844150, "natwest"), RIO: row(863064, "rio tinto"), VOD: row(839923, "vodafone"), NG: row(1004315, "national grid"),
  REL: row(929869, "relx"), PSON: row(938323, "pearson"), PRU: row(1116578, "prudential"), WPP: row(806968, "wpp"),
  SN: row(845982, "smith and nephew"), IHG: row(858446, "intercontinental hotels"), HLN: row(1900304, "haleon"),
  CCEP: row(1650107, "coca cola europacific"),
};

/** Ordinary and preferred shares and units only: 31 to 39 are receipts for foreign companies' shares. */
const BRAZIL_SYMBOL = /^([A-Z]{4})(?:3|4|5|6|11)F?\.SA$/;
const BY_SUFFIX: [RegExp, Record<string, TableRow>][] = [
  [BRAZIL_SYMBOL, brazil], [/^([A-Z]+)\.(?:NS|BO)$/, india], [/^(\d{4})\.T$/, japan], [/^(\d{6})\.KS$/, korea], [/^([A-Z]+)\.L$/, britain],
];

/** The row for this symbol, when the company's name agrees with it. */
export function tableRow(symbol: string, normalizedName: string): TableRow | null {
  for (const [pattern, rows] of BY_SUFFIX) {
    const code = pattern.exec(symbol.trim().toUpperCase())?.[1];
    if (!code || !Object.hasOwn(rows, code)) continue;
    return new RegExp(`(^| )(${rows[code].mark})( |$)`).test(normalizedName) ? rows[code] : null;
  }
  return null;
}
