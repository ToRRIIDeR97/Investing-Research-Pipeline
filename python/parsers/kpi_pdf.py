"""Lays out the tables and the text of a results announcement or report PDF, for the KPI reader.

Run as `python3 kpi_pdf.py <file.pdf> [page-pattern]`; prints one JSON object: {"tables": [{"page", "before", "rows"}],
"text": [...]}. A row is a list of cells {"text", "from", "to"}: column 0 is the label, and a heading covers every column
it stands above. Nothing is interpreted here. With a pattern, only pages whose text matches it are laid out. The file is
untrusted input, so size, page, time and output limits apply.
"""

import json
import os
import re
import sys
import time

from limits import cap_memory

MAX_BYTES = 40 * 1024 * 1024
MAX_PAGES = 700
MAX_LAID_OUT = 120
MAX_SECONDS = 120
MAX_WORDS = 6000
MAX_ROWS = 400
MAX_CELL = 400

NUMBER = re.compile(r"^[(\-−–+]*\s*(?:RMB|HK\$|US\$|R\$|[$¥€£])?\s*[(\-−–+]*\s*\d[\d,.\s]*\s*[)%x]*\s*%?\)?$|^[—–-]+$|^(?:n/?a|n\.m\.?|不适用|不適用)$", re.I)
MARK = re.compile(r"^[\d,()*#†‡]$")
FIGURE_END = re.compile(r"^[\d%)]$")
YEAR = re.compile(r"^(?:19|20)\d\d(?:年)?$")


class Rejected(Exception):
    pass


def page_texts(path, deadline):
    import pypdfium2

    document = pypdfium2.PdfDocument(path)
    try:
        if len(document) > MAX_PAGES:
            raise Rejected(f"The PDF has more than {MAX_PAGES} pages.")
        out = []
        for index in range(len(document)):
            if time.monotonic() > deadline:
                raise Rejected("Reading the PDF took too long.")
            page = document[index]
            textpage = page.get_textpage()
            out.append(textpage.get_text_bounded()[:20000])
            textpage.close()
            page.close()
        return out
    finally:
        document.close()


def without_marks(page):
    """A footnote mark raised beside a figure or a label ("877⁴") would read as more digits, so it is left out."""
    ends = {}
    for char in page.chars:
        ends.setdefault(int(char["x1"]), []).append(char)
    marks = set()
    for char in sorted(page.chars, key=lambda c: c["x0"]):
        size = char["size"]
        if not MARK.match(char["text"]):
            continue
        # Only beside a figure: a mark on a label does no harm, and taking it out would leave a hole in the label.
        for x in range(int(char["x0"]) - 4, int(char["x0"]) + 2):
            for last in ends.get(x, ()):
                beside = -1 <= char["x0"] - last["x1"] < 0.3 * last["size"] and abs(last["bottom"] - char["bottom"]) < last["size"]
                smaller = size < 0.75 * last["size"] and char["bottom"] < last["bottom"] - 0.15 * last["size"]
                # "1,2": the next character of a mark already found.
                more = id(last) in marks and abs(last["size"] - size) < 0.1 and abs(last["bottom"] - char["bottom"]) < 0.5
                if beside and (smaller and FIGURE_END.match(last["text"]) or more):
                    marks.add(id(char))
    return page.filter(lambda o: id(o) not in marks) if marks else page


def lines_of(page):
    """Words grouped into lines, and each line into cells where the space is wider than between words."""
    words = without_marks(page).extract_words(x_tolerance=1.5, y_tolerance=2, keep_blank_chars=False, use_text_flow=False)[:MAX_WORDS]
    words.sort(key=lambda w: ((w["top"] + w["bottom"]) / 2, w["x0"]))
    rows = []
    for word in words:
        middle, height = (word["top"] + word["bottom"]) / 2, max(4.0, word["bottom"] - word["top"])
        if rows and abs(middle - rows[-1]["middle"]) < 0.45 * min(height, rows[-1]["height"]):
            rows[-1]["words"].append(word)
        else:
            rows.append({"middle": middle, "height": height, "words": [word]})
    lines = []
    for row in rows:
        cells = []
        for word in sorted(row["words"], key=lambda w: w["x0"]):
            last = cells[-1] if cells else None
            gap = word["x0"] - last["x1"] if last else 0
            # Two numbers are two cells even when their columns are close; a sign or bracket stays with its number.
            apart = last and (gap > 0.95 * row["height"] or (gap > 0.35 * row["height"] and NUMBER.match(last["text"]) and NUMBER.match(word["text"]) and len(word["text"]) > 1))
            if last and not apart:
                last["text"] += (" " if gap > 0.12 * row["height"] else "") + word["text"]
                last["x1"] = max(last["x1"], word["x1"])
            else:
                cells.append({"text": word["text"], "x0": word["x0"], "x1": word["x1"]})
        for cell in cells:
            cell["text"] = cell["text"][:MAX_CELL]
        lines.append({"middle": row["middle"], "height": row["height"], "cells": cells})
    return lines


def is_figure(text):
    return bool(NUMBER.match(text)) and not YEAR.match(text)


def columns_of(block):
    """Where the figures stand: their spans, merged when they overlap."""
    spans = sorted((c["x0"], c["x1"]) for line in block for i, c in enumerate(line["cells"]) if i and is_figure(c["text"]))
    columns = []
    for x0, x1 in spans:
        if columns and x0 < columns[-1][1]:
            columns[-1][1] = max(columns[-1][1], x1)
        else:
            columns.append([x0, x1])
    return columns


def place(cell, columns, edges):
    if cell["x1"] <= columns[0][0] and (cell["x0"] + cell["x1"]) / 2 < edges[0]:
        return 0, 1
    over = [i for i, (x0, x1) in enumerate(columns) if cell["x0"] < x1 and cell["x1"] > x0]
    if not over:
        middle = (cell["x0"] + cell["x1"]) / 2
        over = [min(range(len(columns)), key=lambda i: abs((columns[i][0] + columns[i][1]) / 2 - middle))]
    start = 0 if cell["x0"] < edges[0] - 40 and is_figure(cell["text"]) is False and over[0] == 0 and len(over) == 1 and cell["x1"] < columns[0][1] - 2 and cell["x0"] < columns[0][0] - 60 else over[0] + 1
    return start, over[-1] + 2


def laid_out(block):
    columns = columns_of(block)
    if not columns:
        return []
    edges = [columns[0][0]]
    rows = []
    for line in block[:MAX_ROWS]:
        cells = []
        for cell in line["cells"]:
            start, end = place(cell, columns, edges)
            cells.append({"text": cell["text"], "from": start, "to": max(end, start + 1)})
        rows.append(cells)
    return rows


def read_page(page, number, tables, text, before):
    lines, width = lines_of(page), float(page.width)
    block, paragraph = [], []

    def end_paragraph():
        if paragraph:
            text.append(" ".join(paragraph)[:3000])
            paragraph.clear()

    def end_block():
        figures = sum(1 for line in block if any(i and is_figure(c["text"]) for i, c in enumerate(line["cells"])))
        if figures >= 2:
            rows = laid_out(block)
            if rows:
                tables.append({"page": number, "before": " ".join(text[-3:] if not before else before + text[-3:])[-400:], "rows": rows})
        else:
            for line in block:
                text.append(" ".join(c["text"] for c in line["cells"])[:3000])
        block.clear()

    last = None
    for line in lines:
        cells = line["cells"]
        far = last is not None and line["middle"] - last > 3.2 * line["height"]
        prose = len(cells) == 1 and (cells[0]["x1"] - cells[0]["x0"] > 0.62 * width)
        if far:
            end_paragraph()
            if len(block) > 2:
                end_block()
        if prose or (paragraph and len(cells) == 1 and not far and not is_figure(cells[0]["text"])):
            end_block()
            paragraph.append(cells[0]["text"])
            if not prose:
                end_paragraph()
        else:
            end_paragraph()
            block.append(line)
        last = line["middle"]
    end_paragraph()
    end_block()


def read(path, pattern=None):
    import pdfplumber

    if os.path.getsize(path) > MAX_BYTES:
        raise Rejected("The PDF is larger than 40 MB.")
    deadline = time.monotonic() + MAX_SECONDS
    texts = page_texts(path, deadline)
    if sum(len(t) for t in texts) < 40 * len(texts):
        raise Rejected("The PDF holds pictures of pages, not text.")
    wanted = [i for i, t in enumerate(texts) if re.search(r"\d", t) and (not pattern or re.search(pattern, t, re.I))][:MAX_LAID_OUT]
    tables, text = [], []
    with pdfplumber.open(path) as document:
        for index in wanted:
            if time.monotonic() > deadline:
                raise Rejected("Reading the PDF took too long.")
            page = document.pages[index]
            read_page(page, index + 1, tables, text, [])
            page.close()
    return {"pages": len(texts), "read": len(wanted), "tables": tables, "text": text}


if __name__ == "__main__":
    cap_memory()
    try:
        result = read(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None)
    except Rejected as reason:
        result = {"error": str(reason)}
    except Exception:
        result = {"error": "The PDF couldn't be read."}
    json.dump(result, sys.stdout, ensure_ascii=False)
