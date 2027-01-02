"""Reads the consolidated income statement, balance sheet and cash flow from an annual report PDF.

Run as `python3 statement_pdf.py <file.pdf>`; prints one JSON object. No model calls and no guessing: a line whose
label isn't in the tables below is ignored, and anything unclear rejects the file with a reason. The file is
untrusted input, so size, page and time limits apply. The caller still runs the arithmetic checks.
"""

import json
import os
import re
import sys
import time
from datetime import date
from decimal import Decimal

from limits import cap_memory

MAX_BYTES = 40 * 1024 * 1024
MAX_PAGES = 600
MAX_SECONDS = 150
MAX_STATEMENT_PAGES = 4
MAX_LINE = 300


class Rejected(Exception):
    pass


HEADINGS = {
    "income": r"consolidated (profit and loss account|statements? of profit or loss|statements? of (comprehensive )?income|statements? of earnings|income statements?)",
    "balance": r"consolidated (statements? of financial position|balance sheets?)",
    "cash": r"consolidated (statements? of cash flows?|cash flow statements?)",
}
NOT_A_STATEMENT = re.compile(r"notes? to|summary|five[- ]year|ten[- ]year|highlights|contents|auditor|changes in equity|company statement|parent company|review of")

MONTHS = {m: i + 1 for i, m in enumerate(
    ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"])}
MONTH = "|".join(MONTHS)

CURRENCIES = [
    ("HKD", r"hk\$|hong kong dollars?|\bhkd\b"),
    ("CNY", r"\brmb\b|renminbi|\bcny\b"),
    ("USD", r"us\$|u\.s\. ?dollars?|united states dollars?|\busd\b"),
]
SCALES = [
    (Decimal(10) ** 9, r"\bbillions?\b|\bbn\b"),
    (Decimal(10) ** 6, r"\bmillions?\b|\$ ?m\b|rmb ?m\b|['’]m\b"),
    (Decimal(10) ** 3, r"['’]000\b|\bthousands?\b"),
]

NUMBER = r"\(?-?\d{1,3}(?:,\d{3})*(?:\.\d+)?\)?|\(?-?\d+(?:\.\d+)?\)?|[–—-]|nil"
TOKEN = re.compile(rf"^(?:{NUMBER})$", re.I)
NOTE = re.compile(r"(?:\s+|^)\d{1,2}(?:\([a-z0-9]+\))*(?:(?:,\s*|\s*&\s*)\d{1,2}(?:\([a-z0-9]+\))*)*$", re.I)

# Each label is anchored, so a line is used only when it says exactly this.
INCOME = {
    "revenue": r"(total )?(revenues?|turnover)|operating revenue|revenue from contracts with customers",
    "cost_of_revenue": r"cost of (revenues?|sales|goods sold)",
    "gross_profit": r"gross profit",
    "research_and_development": r"research and development (expenses|costs|expenditure)",
    "_selling": r"(selling|sales|distribution)( and (marketing|distribution))? (expenses|costs)",
    "_admin": r"(general and )?administrative (expenses|costs)",
    "selling_general_administrative": r"selling, general and administrative (expenses|costs)",
    "operating_income": r"operating (profit|income)( ?/ ?\(loss\))?|(income|profit|\(loss\) ?/ ?profit|profit ?/ ?\(loss\)) from operations",
    "interest_expense": r"finance costs|interest expense",
    "income_tax_expense": r"income tax( expense| credit| \(expense\) ?/ ?credit| expense ?/ ?\(credit\))?|taxation|tax expense",
    "_profit": r"(net )?(profit|\(loss\) ?/ ?profit|profit ?/ ?\(loss\)) for the (year|period)|net (income|profit)",
    "net_income": r"(net )?(income|profit)( for the year)? attributable to (the )?(ordinary |equity )?(share|equity ?)holders( of the (company|parent))?",
    "net_interest_income": r"net interest income",
    "provision_for_credit_losses": r"(changes? in )?expected credit losses( and other credit impairment charges)?|credit impairment (charges|losses)",
}
BALANCE = {
    "total_assets": r"total assets",
    "total_liabilities": r"total liabilities",
    "total_current_assets": r"total current assets",
    "total_current_liabilities": r"total current liabilities",
    "stockholders_equity": r"total (shareholders|owners|equity ?holders)[’'] equity|(total )?equity attributable to (the )?(equity holders|owners|shareholders) of the (company|parent)",
    "_total_equity": r"total equity",
    "_non_current_assets": r"total non-current assets",
    "_non_current_liabilities": r"total non-current liabilities",
    "_mezzanine": r"(total )?mezzanine equity",
    "_assets_check": r"total (equity and liabilities|liabilities and equity)",
    "cash_and_equivalents": r"cash and cash equivalents|cash and bank balances|cash and balances at central banks",
    "accounts_receivable": r"accounts receivable|trade receivables|trade and bills receivables?",
    "inventory": r"inventories|inventory",
    "ppe_net": r"property, plant and equipment",
    "goodwill": r"goodwill",
    "intangible_assets": r"(other )?intangible assets",
    "retained_earnings": r"retained (earnings|profits)",
    "accounts_payable": r"accounts payable|trade payables|trade and bills payables?",
    "deferred_revenue": r"deferred revenue|contract liabilities",
    "_debt": r"(bank )?borrowings|bank loans( and overdrafts)?|notes payable|bonds payable|debt securities in issue",
}
CASH = {
    "operating_cash_flow": r"net cash (flows? )?(generated from|from|used in|inflow from|(generated )?from ?/ ?\(used in\)|\(used in\) ?/ ?(generated )?from) operating activities",
    "capital_expenditures": r"(purchases?|acquisition|additions?)( of)?( ?/ ?prepayments for)? (items of )?(property, plant and equipment|property and equipment|fixed assets)\b.*",
    "dividends_paid": r"(?!.*non-controlling)dividends paid( to .*(shareholders|owners|equity holders).*)?",
    "share_repurchases": r"(payments? for (the )?)?(repurchases?|buy-?backs?) of (the company[’']s )?(own )?(ordinary )?shares",
    "depreciation_amortization": r"depreciation and amorti[sz]ation",
}
TABLES = {"income": INCOME, "balance": BALANCE, "cash": CASH}
ATTRIBUTABLE_OWNERS = re.compile(r"^(the )?(company's |ordinary |equity )*(equity holders|owners|shareholders)( of the (company|parent)( company)?)?$")
OWED = {"total_liabilities", "total_current_liabilities", "_non_current_liabilities", "current_debt", "long_term_debt", "accounts_payable", "deferred_revenue"}
SPENDING = {"cost_of_revenue", "research_and_development", "selling_general_administrative", "interest_expense",
            "capital_expenditures", "dividends_paid", "share_repurchases"}


def page_texts(path, deadline):
    """A quick pass over every page to find the statements."""
    import pypdfium2

    document = pypdfium2.PdfDocument(path)
    try:
        if len(document) > MAX_PAGES:
            raise Rejected(f"The PDF has more than {MAX_PAGES} pages.")
        texts = []
        for index in range(len(document)):
            if time.monotonic() > deadline:
                raise Rejected("Reading the PDF took too long.")
            page = document[index]
            textpage = page.get_textpage()
            texts.append(textpage.get_text_bounded()[:20000])
            textpage.close()
            page.close()
        return texts
    finally:
        document.close()


def statement_kind(lines):
    """Which statement a page belongs to, judged by its heading."""
    head = " ".join(lines[:6]).lower()
    for kind, pattern in HEADINGS.items():
        found = re.search(pattern, head)
        if found and not NOT_A_STATEMENT.search(head[: found.end() + 40]):
            return kind
    return None


CURRENCY_TOKEN = re.compile(r"(RMB|HK\$|US\$)(?:['’]?(?:000|m|M|Million|million))?")


def convenience_columns(lines, years):
    """A translation column (usually US$) after the year columns: how many there are, and the main currency."""
    for line in lines[:20]:
        tokens = line.split()
        found = [CURRENCY_TOKEN.fullmatch(t) for t in tokens]
        if len(tokens) > 1 and all(found):
            codes = [{"RMB": "CNY", "HK$": "HKD", "US$": "USD"}[m.group(1)] for m in found]
            if len(set(codes)) == 1:
                return 0, None
            extra = len(codes) - len(years)
            if extra == 1 and len(set(codes[: len(years)])) == 1 and codes[-1] != codes[0]:
                return extra, codes[0]
            raise Rejected("The statements have currency columns that couldn't be told apart.")
    return 0, None


def year_header(lines):
    """The year of each value column, and where the header is."""
    for index, line in enumerate(lines[:20]):
        years = [int(y) for y in re.findall(r"\b(20\d\d)\b", line)]
        rest = re.sub(rf"\b(20\d\d|\d{{1,2}}|{MONTH}|notes?|restated|audited|as at|year ended|for the year ended)\b", "", line.lower())
        if 2 <= len(years) <= 5 and len(set(years)) == len(years) and len(re.sub(r"[^a-z]", "", rest)) <= 6 \
                and (years == sorted(years) or years == sorted(years, reverse=True)):
            return index, years
    return None


def period_end(lines):
    text = " ".join(lines[:15]).lower()
    if re.search(r"(six|three|nine) months|half[- ]year|\binterim\b|\bquarter(ly)?\b", text):
        raise Rejected("This is an interim statement, not a full year.")
    found = re.search(rf"(\d{{1,2}})(?:st|nd|rd|th)? ({MONTH})", text)
    if found:
        return MONTHS[found.group(2)], int(found.group(1))
    found = re.search(rf"({MONTH}) (\d{{1,2}})\b", text)
    if found:
        return MONTHS[found.group(1)], int(found.group(2))
    return None


def unit_of(lines, everything, column_currency=None):
    """Currency and scale stated on the statement itself."""
    head = " ".join(lines[:15]).lower()
    scale = next((value for value, pattern in SCALES if re.search(pattern, head)), None)
    found = [code for code, pattern in CURRENCIES if re.search(pattern, head)]
    if column_currency:
        found = [column_currency]
    if not found and "$" in head:
        # A bare "$" is only read when the report says which dollar it presents in.
        stated = re.search(r"(?:presentation currency[^.]{0,60}?|financial statements (?:are|is) presented in )(us dollars?|united states dollars?|hong kong dollars?)", everything)
        if stated:
            found = ["HKD" if "hong" in stated.group(1) else "USD"]
    if scale is None or len(found) != 1:
        return None
    return found[0], scale


def to_number(token):
    if token in ("–", "—", "-") or token.lower() == "nil":
        return Decimal(0)
    negative = token.startswith("(") and token.endswith(")")
    value = Decimal(token.strip("()").replace(",", ""))
    return -value if negative else value


def split_row(line, columns):
    """(label, values) when the line ends in exactly one number per column, after an optional note number."""
    parts = line.split()
    count = 0
    while count < len(parts) and TOKEN.match(parts[-1 - count]):
        count += 1
    if count < columns or count > columns + 1:
        return None
    values = parts[len(parts) - columns:]
    label = " ".join(parts[: len(parts) - columns])
    # A small bare integer beside grouped figures is a note number, which means a column is missing.
    if re.fullmatch(r"\d{1,2}", values[0]) and any("," in v for v in values[1:]):
        return None
    label = NOTE.sub("", label).strip()
    return label, [to_number(v) for v in values]


def clean(label):
    text = label.lower().replace("’", "'").replace("’", "'")
    text = re.sub(r"^[-–—•\s]+", "", text)
    return re.sub(r"\s+", " ", text).strip(" :*†")


def match(table, label):
    for code, pattern in table.items():
        if re.fullmatch(pattern.replace("’", "'"), label):
            return code
    return None


def close(a, b, terms):
    return abs(a - b) <= max(2, terms)


def read_statement(kind, lines, columns, found, page_of, extra=0):
    """Adds what this statement says to `found`: code -> (values per column, label, page)."""
    table = TABLES[kind]
    section, pending, block = "", "", []
    subsection = ""

    def put(code, values, label, page):
        # Deferred revenue means the current part; a non-current line alone would understate it badly.
        if code == "deferred_revenue" and section != "current liabilities":
            return
        found.setdefault(code, (values, label[:120], page))

    for index, line in enumerate(lines):
        line = line[:MAX_LINE].strip()
        page = page_of[index]
        row = split_row(line, columns + extra)
        if row is None:
            text = clean(line)
            if not text:
                continue
            bare = re.sub(r"(\s+\d{1,2}(\([a-z]\))?)+$", "", text)  # headings can carry a note number
            if re.fullmatch(r"(non-current assets|current assets|non-current liabilities|current liabilities)", text):
                section, block, pending = text, [], ""
            elif re.fullmatch(r"(equity|liabilities|assets|equity and liabilities)", text):
                section, block, pending = text, [], ""
            elif re.match(r"(equity )?attributable to|earnings per share|cash flows from", text) or re.fullmatch(r"(operating )?revenues?|turnover", bare):
                subsection, block, pending = bare, [], text
            else:
                pending = f"{pending} {text}".strip()[-240:]
            continue
        label, values = row
        values = values[:columns]
        label = clean(label)
        context = f"{subsection} {pending}".strip()

        if not label:
            # An unlabelled total is accepted only under a known header and only when the rows above add up to it.
            if len(block) >= 2 and all(close(sum(b[c] for b in block), values[c], len(block)) for c in range(columns)):
                if kind == "income" and re.fullmatch(r"(operating )?revenues?|turnover", subsection):
                    put("revenue", values, "Revenues (total)", page)
                elif kind == "balance" and section == "current assets":
                    put("total_current_assets", values, "Current assets (total)", page)
                elif kind == "balance" and section == "current liabilities":
                    put("total_current_liabilities", values, "Current liabilities (total)", page)
                elif kind == "balance" and section == "non-current assets":
                    put("_non_current_assets", values, "Non-current assets (total)", page)
                elif kind == "balance" and section == "non-current liabilities":
                    put("_non_current_liabilities", values, "Non-current liabilities (total)", page)
                elif kind == "balance" and "attributable" in context:
                    put("stockholders_equity", values, "Equity attributable to owners (total)", page)
            block, pending = [], ""
            continue

        block.append(values)
        full = clean(f"{pending} {label}") if pending else label
        code = match(table, label) or match(table, full)

        if kind == "income":
            under = f"{subsection} {pending}"
            if "attributable to" in under and ATTRIBUTABLE_OWNERS.match(label) and "comprehensive" not in context:
                if ("profit" in found or "profit" in under) and "net_income" not in found:
                    put("net_income", values, f"Profit attributable to {label}", page)
            if "earnings per share" in context or "earnings per share" in full:
                kind_of = re.match(r"(basic|diluted)\b", label) or re.search(r"\b(basic|diluted)\b", full)
                if kind_of:
                    cents = Decimal("0.01") if re.search(r"\bcents\b", context) else Decimal(1)
                    put(f"{kind_of.group(1)}_eps", [v * cents for v in values], f"Earnings per share, {kind_of.group(1)}", page)
                pending = ""
                continue
        if code == "_profit":
            found.setdefault("profit", (values, label, page))
        elif code == "_debt":
            side = "current_debt" if section == "current liabilities" else "long_term_debt" if section == "non-current liabilities" else None
            if side:
                before = found.get(side)
                if before is None:
                    found[side] = (values, label, page)
                elif label not in before[1].split(" + "):
                    found[side] = ([a + b for a, b in zip(before[0], values)], f"{before[1]} + {label}", before[2])
        elif code:
            put(code, values, full if match(table, label) is None else label, page)
        pending = ""


def derive_totals(found):
    """Some balance sheets state no grand totals, only the two halves of each side."""
    for total, first, second in (("total_assets", "_non_current_assets", "total_current_assets"),
                                 ("total_liabilities", "_non_current_liabilities", "total_current_liabilities")):
        if total not in found and first in found and second in found:
            a, b = found[first], found[second]
            found[total] = ([abs(x) + abs(y) for x, y in zip(a[0], b[0])], "derived: non-current plus current", a[2])


def extract(path):
    deadline = time.monotonic() + MAX_SECONDS
    if os.path.getsize(path) > MAX_BYTES:
        raise Rejected("The PDF is larger than 40 MB.")
    with open(path, "rb") as handle:
        if handle.read(5) != b"%PDF-":
            raise Rejected("The file is not a PDF.")
    try:
        texts = page_texts(path, deadline)
    except Rejected:
        raise
    except Exception:
        raise Rejected("The PDF couldn't be opened. It may be damaged or password protected.")
    if sum(1 for t in texts if len(t.strip()) > 50) < max(1, len(texts) // 5):
        raise Rejected("The pages are pictures with no text to read.")

    everything = " ".join(texts).lower().replace("\r", " ").replace("\n", " ")
    candidates = [i for i, t in enumerate(texts) if statement_kind([l.strip() for l in t.splitlines() if l.strip()][:8])]
    if not candidates:
        if sum(1 for t in texts if len(re.findall(r"[\x01-\x08]", t)) > 50) > 5:
            raise Rejected("Some pages' text can't be read: the PDF's fonts carry no character map.")
        raise Rejected("No consolidated statements were found by their headings.")

    import pdfplumber

    pages = {}
    with pdfplumber.open(path) as pdf:
        for index in candidates[:80]:
            if time.monotonic() > deadline:
                raise Rejected("Reading the PDF took too long.")
            page = pdf.pages[index]
            lines = [l.strip() for l in (page.extract_text() or "").splitlines() if l.strip()]
            page.close()
            kind = statement_kind(lines)
            header = year_header(lines)
            if kind and header and sum(1 for l in lines if split_row(l, len(header[1])) or split_row(l, len(header[1]) + 1)) >= 4:
                pages[index] = (kind, lines)

    # Consecutive pages under the same heading are one statement.
    groups = []
    for index in sorted(pages):
        kind, lines = pages[index]
        if groups and groups[-1]["kind"] == kind and index == groups[-1]["pages"][-1] + 1 and len(groups[-1]["pages"]) < MAX_STATEMENT_PAGES:
            groups[-1]["pages"].append(index)
        else:
            groups.append({"kind": kind, "pages": [index]})

    needed = {"income": [("revenue", "net_interest_income"), ("profit", "net_income")], "balance": [("total_assets",)], "cash": [("operating_cash_flow",)]}
    result, chosen = {}, {}
    for kind in ("income", "balance", "cash"):
        for group in (g for g in groups if g["kind"] == kind):
            lines, page_of = [], []
            for index in group["pages"]:
                page_lines = pages[index][1]
                lines += page_lines
                page_of += [index + 1] * len(page_lines)
            header = year_header(lines)
            extra, column_currency = convenience_columns(lines, header[1])
            unit, end = unit_of(lines, everything, column_currency), period_end(lines)
            if not unit or not end:
                continue
            found = {}
            read_statement(kind, lines, len(header[1]), found, page_of, extra)
            derive_totals(found)
            if all(any(code in found for code in options) for options in needed[kind]):
                chosen[kind] = (header[1], unit, end, found, [i + 1 for i in group["pages"]])
                break
        if kind not in chosen and kind != "cash":
            name = "income statement" if kind == "income" else "balance sheet"
            raise Rejected(f"The consolidated {name} couldn't be read: its heading, year columns, unit or main lines weren't recognised.")

    currency, end = chosen["income"][1][0], chosen["income"][2]
    for kind, (_, unit, kind_end, _, _) in chosen.items():
        if unit[0] != currency or kind_end != end:
            raise Rejected("The statements don't agree on the currency or the year end.")

    for kind, (years, (_, scale), _, found, group_pages) in chosen.items():
        if "net_income" not in found and "profit" in found:
            found["net_income"] = found["profit"]
        if "selling_general_administrative" not in found and "_selling" in found and "_admin" in found:
            a, b = found["_selling"], found["_admin"]
            found["selling_general_administrative"] = ([x + y for x, y in zip(a[0], b[0])], f"{a[1]} + {b[1]}", a[2])
        # Where expenses are shown in brackets, a positive tax line is a credit.
        bracketed = any(code in found and found[code][0][0] < 0 for code in ("cost_of_revenue", "interest_expense", "_admin", "_selling"))
        for column, year in enumerate(years):
            mezzanine = found["_mezzanine"][0][column] if "_mezzanine" in found else Decimal(0)
            try:
                day = date(year, end[0], end[1]).isoformat()
            except ValueError:
                raise Rejected("The year end date couldn't be read.")
            period = result.setdefault(day, {"period_end": day, "values": {}, "total_equity": None})
            for code, (values, label, page) in found.items():
                value = values[column]
                if code in ("_total_equity", "_assets_check"):
                    if code == "_total_equity":
                        period["total_equity"] = float((value + mezzanine) * scale)
                    elif "total_assets" in found and not close(value, found["total_assets"][0][column], 2):
                        raise Rejected("Total assets don't match total equity and liabilities.")
                    continue
                if code.startswith("_") or code == "profit":
                    continue
                if code in SPENDING or code in OWED:
                    value = abs(value)
                elif code == "income_tax_expense" and bracketed:
                    value = -value
                if not code.endswith("_eps"):
                    value *= scale
                period["values"].setdefault(code, {"value": float(value), "label": label, "page": page})

    return {
        "currency": currency,
        "periods": sorted(result.values(), key=lambda p: p["period_end"], reverse=True),
        "pages": {kind: c[4] for kind, c in chosen.items()},
    }


def main():
    if len(sys.argv) != 2:
        print(json.dumps({"error": "Usage: statement_pdf.py <file.pdf>"}))
        return 2
    cap_memory()
    try:
        print(json.dumps(extract(sys.argv[1])))
    except Rejected as reason:
        print(json.dumps({"error": str(reason)}))
    except Exception as error:  # A malformed file must not take the caller down.
        print(json.dumps({"error": f"The PDF couldn't be read ({type(error).__name__})."}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
