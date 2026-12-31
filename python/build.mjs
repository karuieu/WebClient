import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { brotliCompress, constants } from "node:zlib";
import { loadPyodide, version } from "pyodide";

const here = path.dirname(fileURLToPath(import.meta.url));
const target = path.join(here, "../public/python");
const pyodideDir = path.dirname(createRequire(import.meta.url).resolve("pyodide/package.json"));

const GROUPS = {
  tables: ["numpy", "pandas", "python-dateutil", "pytz", "six", "packaging", "python-calamine", "openpyxl", "et-xmlfile"],
  charts: ["matplotlib", "contourpy", "cycler", "fonttools", "kiwisolver", "pillow", "pyparsing"],
};

// The rest is in Pyodide's own lock file, which has the hash of every package it lists.
const FROM_PYPI = {
  openpyxl: {
    url: "https://files.pythonhosted.org/packages/c0/da/977ded879c29cbd04de313843e76868e6e13408a94ed6b987245dc7c8506/openpyxl-3.1.5-py2.py3-none-any.whl",
    sha256: "5282c12b107bffeef825f4617dc029afaf41d0ea60823bbb665ef3079dc79de2",
  },
  "et-xmlfile": {
    url: "https://files.pythonhosted.org/packages/c1/8b/5fe2cc11fee489817272089c4203e679c63b570a5aaeb18d852ae3cbba6a/et_xmlfile-2.0.0-py3-none-any.whl",
    sha256: "7a91720bc756843502c3b7504c77b8fe44217c85c537d85037f0f536151b2caa",
  },
};

const own = (name) => readFile(path.join(here, name));
const fromPyodide = (name) => readFile(path.join(pyodideDir, name));
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function download(name, lock) {
  const locked = lock.packages[name];
  const { url, sha256: expected } = FROM_PYPI[name] ?? {
    url: `https://cdn.jsdelivr.net/pyodide/v${version}/full/${locked.file_name}`,
    sha256: locked.sha256,
  };
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (sha256(bytes) !== expected) throw new Error(`${url} has a different hash than the pinned one`);
  return bytes;
}

// The worker is one classic script: Chromium refuses a module worker made from a blob in a sandboxed frame.
async function workerScript() {
  const [asm, loader, worker, python] = await Promise.all([
    fromPyodide("pyodide.asm.mjs"),
    fromPyodide("pyodide.mjs"),
    own("worker.js"),
    own("karui.py"),
  ]);
  const replaceOnce = (text, pattern, replacement) => {
    if (!pattern.test(text)) throw new Error(`Pyodide ${version} no longer has ${pattern}`);
    return text.replace(pattern, replacement);
  };
  const asmBody = replaceOnce(String(asm), /export default (\w+);/, "return $1;").replaceAll("import.meta.url", "location.href");
  const loaderBody = replaceOnce(String(loader), /export\{(\w+) as loadPyodide,\w+ as version\};/, "return $1;")
    .replace(/\/\/# sourceMappingURL=.*/, "");
  return Buffer.from(
    `const createPyodideModule = (() => {${asmBody}\n})();\nconst loadPyodide = (() => {${loaderBody}\n})();\n` +
      `const KARUI_PY = ${JSON.stringify(String(python))};\n${worker}`,
  );
}

// Python reads .pyc files without compiling them first, which cuts the start by more than half.
async function archives(wheels) {
  const pyodide = await loadPyodide();
  pyodide.FS.writeFile("/stdlib.zip", await fromPyodide("python_stdlib.zip"));
  for (const [name, bytes] of wheels) pyodide.FS.writeFile(`/${name}.whl`, bytes);
  pyodide.runPython(String(await own("pack.py")));
  const pack = pyodide.globals.get("pack");
  const make = (out, sources) => {
    pack(out, pyodide.toPy(sources));
    return Buffer.from(pyodide.FS.readFile(out));
  };
  const wheelPaths = (names) => names.map((name) => `/${name}.whl`);
  return {
    "stdlib.zip": make("/out-stdlib.zip", ["/stdlib.zip"]),
    "tables.zip": make("/out-tables.zip", wheelPaths(GROUPS.tables)),
    "charts.zip": make("/out-charts.zip", wheelPaths(GROUPS.charts)),
  };
}

const compress = (bytes) =>
  promisify(brotliCompress)(bytes, {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: 10,
      [constants.BROTLI_PARAM_LGWIN]: 24,
      [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length,
    },
  });

async function packages() {
  const lock = JSON.parse(await fromPyodide("pyodide-lock.json"));
  const names = Object.values(GROUPS).flat();
  const wheels = await Promise.all(names.map(async (name) => [name, await download(name, lock)]));
  return { "pyodide.wasm": await fromPyodide("pyodide.asm.wasm"), ...(await archives(wheels)) };
}

// The folder's name is a hash of what it is made from, so browsers keep its files forever, and a change of our own
// code doesn't send the packages again.
async function writeFolder(sources, make) {
  const id = sha256(Buffer.concat([Buffer.from(version), ...sources])).slice(0, 16);
  const folder = path.join(target, id);
  const sizesFile = path.join(folder, "sizes.json");
  if (!existsSync(folder)) {
    const files = Object.entries(await make());
    const staging = `${folder}.new`;
    await rm(staging, { recursive: true, force: true });
    await mkdir(staging, { recursive: true });
    await Promise.all(files.map(async ([name, bytes]) => writeFile(path.join(staging, name), await compress(bytes))));
    await writeFile(path.join(staging, "sizes.json"), JSON.stringify(Object.fromEntries(files.map(([name, bytes]) => [name, bytes.length]))));
    await rename(staging, folder);
  }
  const sizes = JSON.parse(await readFile(sizesFile, "utf8"));
  return { id, files: Object.fromEntries(Object.entries(sizes).map(([name, size]) => [name, { path: `${id}/${name}`, size }])) };
}

const [build, pack, worker, python] = await Promise.all(["build.mjs", "pack.py", "worker.js", "karui.py"].map(own));
const heavy = await writeFolder([build, pack], packages);
const light = await writeFolder([build, worker, python], async () => ({ "worker.js": await workerScript() }));
await writeFile(path.join(target, "sandbox.html"), await own("sandbox.html"));
await writeFile(path.join(target, "manifest.json"), JSON.stringify({ ...heavy.files, ...light.files }));
const current = new Set([heavy.id, light.id, "sandbox.html", "manifest.json"]);
for (const name of await readdir(target)) {
  if (!current.has(name)) await rm(path.join(target, name), { recursive: true });
}
