import re
import zipfile
from importlib import _bootstrap_external

UNUSED = re.compile(
    r"(^|/)tests?/|/testing/data/|/sample_data/"
    r"|\.(pyi|c|h|pxd|pyx|a)$"
    r"|/mpl-data/(images|plot_directive|fonts/afm|fonts/pdfcorefonts)/"
)


def compiled(source, name):
    pyc = _bootstrap_external._code_to_timestamp_pyc(compile(source, name, "exec", dont_inherit=True))
    # Flag 1 is a pyc that Python never checks against its source, which isn't there.
    return bytes(pyc[:4]) + (1).to_bytes(4, "little") + bytes(8) + bytes(pyc[16:])


def pack(out, sources):
    with zipfile.ZipFile(out, "w", zipfile.ZIP_STORED) as target:
        for path in sources:
            with zipfile.ZipFile(path) as source:
                for name in source.namelist():
                    if name.endswith("/") or (UNUSED.search(name) and ".dist-info/" not in name):
                        continue
                    data = source.read(name)
                    if name.endswith(".py"):
                        name, data = name + "c", compiled(data, name)
                    target.writestr(zipfile.ZipInfo(name), data)
