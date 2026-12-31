import csv
import io
import json
import linecache
import os
import re
import sys
import traceback
import warnings
from pathlib import Path

import pandas as pd
from pyodide.code import eval_code_async

FILES = Path("/files")
CODE = "code.py"
MAX_OUTPUT = 12_000
MAX_ERROR = 3_000
MAX_ABOUT = 6_000
MAX_COLUMNS = 80
SAMPLE_ROWS = 5
TEXT_SAMPLE = 64 * 1024

FILES.mkdir()
os.chdir(FILES)
pd.set_option("display.width", 200, "display.max_columns", 50, "io.excel.xlsx.reader", "calamine")

scope = {"__name__": "__main__"}
charts_ready = False


class Output(io.TextIOBase):
    """Keeps the start of what is printed: a loop that prints forever must not fill the memory."""

    def __init__(self):
        self.parts = []
        self.length = 0

    def writable(self):
        return True

    def write(self, text):
        room = MAX_OUTPUT - self.length
        if room > 0:
            self.parts.append(text[:room])
        self.length += len(text)
        return len(text)

    def text(self):
        text = "".join(self.parts).rstrip()
        hidden = self.length - MAX_OUTPUT
        return f"{text}\n[{hidden} more characters were cut here]" if hidden > 0 else text


def use_charts():
    global charts_ready
    import matplotlib

    matplotlib.use("agg")
    matplotlib.rcParams.update({"figure.dpi": 130, "savefig.dpi": 130, "figure.autolayout": True})
    # plt.show() has no window here, and every open figure becomes a chart anyway.
    warnings.filterwarnings("ignore", message=".*non-interactive")
    charts_ready = True


def put(name, data):
    (FILES / name).write_bytes(data)


def saved_files():
    found = {}
    for path in FILES.rglob("*"):
        if path.is_file():
            stat = path.stat()
            found[str(path.relative_to(FILES))] = (stat.st_mtime_ns, stat.st_size)
    return found


def open_figures():
    import matplotlib.pyplot as plt

    images = []
    for number in plt.get_fignums():
        image = io.BytesIO()
        plt.figure(number).savefig(image, format="png")
        images.append(image.getvalue())
    return images


def close_figures():
    import matplotlib.pyplot as plt

    plt.close("all")


def error_text(error):
    frames = error.__traceback__
    while frames and frames.tb_frame.f_code.co_filename != CODE:
        frames = frames.tb_next
    return "".join(traceback.format_exception(type(error), error, frames))[-MAX_ERROR:].rstrip()


async def run(code):
    before = saved_files()
    linecache.cache[CODE] = (len(code), None, code.splitlines(keepends=True), CODE)
    output = Output()
    streams = sys.stdout, sys.stderr
    sys.stdout = sys.stderr = output
    error = ""
    charts = []
    try:
        value = await eval_code_async(code, scope, filename=CODE)
        if value is not None and not type(value).__module__.startswith("matplotlib"):
            print(value)
        if charts_ready:
            charts = open_figures()
    except BaseException as caught:
        error = error_text(caught)
    finally:
        sys.stdout, sys.stderr = streams
        if charts_ready:
            close_figures()

    saved = [name for name, state in saved_files().items() if before.get(name) != state]
    pictures = [name for name in saved if name.lower().endswith(".png")]
    if pictures:
        charts = [(FILES / name).read_bytes() for name in pictures]
    files = [{"name": name, "bytes": (FILES / name).read_bytes()} for name in saved if name not in pictures]
    return {"output": output.text(), "error": error, "charts": charts, "files": files}


def short(value, limit=60):
    text = " ".join(str(value).split())
    return text if len(text) <= limit else text[: limit - 1] + "…"


def table_about(table):
    lines = [f"{len(table)} rows, {len(table.columns)} columns:"]
    for name in table.columns[:MAX_COLUMNS]:
        column = table[name]
        empty = int(column.isna().sum())
        lines.append(f"- {short(name)}: {column.dtype}" + (f", {empty} empty" if empty else ""))
    if len(table.columns) > MAX_COLUMNS:
        lines.append(f"- and {len(table.columns) - MAX_COLUMNS} more")
    sample = table.iloc[:SAMPLE_ROWS, :MAX_COLUMNS].map(short)
    lines.append("First rows:")
    lines.append(sample.to_csv(index=False).rstrip())
    return "\n".join(lines)


def encoding_of(data):
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        return "utf-16"
    try:
        data.decode("utf-8")
    except UnicodeDecodeError:
        return "cp1250"
    return "utf-8-sig" if data.startswith(b"\xef\xbb\xbf") else "utf-8"


def read_options(path):
    data = path.read_bytes()
    options = {}
    encoding = encoding_of(data)
    if encoding != "utf-8":
        options["encoding"] = encoding
    sample = data[:TEXT_SAMPLE].decode(encoding, errors="replace")
    try:
        separator = csv.Sniffer().sniff(sample, delimiters=",;\t|").delimiter
    except csv.Error:
        separator = "\t" if path.suffix.lower() == ".tsv" else ","
    if separator != ",":
        options["sep"] = separator
        if re.search(rf"(^|{re.escape(separator)})\"?-?\d+,\d+\"?({re.escape(separator)}|\r?$)", sample, re.MULTILINE):
            options["decimal"] = ","
    return options


def json_about(value):
    if isinstance(value, list) and value and all(isinstance(item, dict) for item in value):
        return "A list of objects, as a table: " + table_about(pd.json_normalize(value))
    kind = f"An object with {len(value)} keys" if isinstance(value, dict) else f"A {type(value).__name__}"
    lines = [kind]
    if isinstance(value, dict):
        for key, item in list(value.items())[:MAX_COLUMNS]:
            size = f" of {len(item)}" if isinstance(item, (list, dict)) else ""
            lines.append(f"- {short(key)}: {type(item).__name__}{size}")
    lines.append("Starts with: " + json.dumps(value, ensure_ascii=False)[:1000])
    return "\n".join(lines)


def describe(name):
    path = FILES / name
    kind = path.suffix.lower()
    if kind == ".xlsx":
        sheets = pd.read_excel(path, sheet_name=None)
        about = "\n\n".join(f"Sheet {json.dumps(title, ensure_ascii=False)}: {table_about(sheet)}" for title, sheet in sheets.items())
    elif kind == ".json":
        about = json_about(json.loads(path.read_bytes().decode(encoding_of(path.read_bytes()))))
    else:
        options = read_options(path)
        about = table_about(pd.read_csv(path, low_memory=False, **options))
        if options:
            about = f"Read it with {', '.join(f'{key}={value!r}' for key, value in options.items())}. {about}"
    return about if len(about) <= MAX_ABOUT else about[:MAX_ABOUT] + "\n[cut here]"
