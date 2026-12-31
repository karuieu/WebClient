const HOME = "https://python.invalid/";
const PAGE_BYTES = 65536;

let pyodide;
let karui;

function limitMemory(limit) {
  const { grow } = WebAssembly.Memory.prototype;
  WebAssembly.Memory.prototype.grow = function (pages) {
    if (this.buffer.byteLength + pages * PAGE_BYTES > limit) throw new RangeError("Out of memory");
    return grow.call(this, pages);
  };
}

function unpack(archive) {
  pyodide.unpackArchive(archive, "zip", { extractDir: pyodide.runPython("import site; site.getsitepackages()[0]") });
  pyodide.runPython("import importlib; importlib.invalidate_caches()");
}

const requests = {
  async start({ wasm, stdlib, tables, memoryLimit }) {
    limitMemory(memoryLimit);
    // Pyodide asks for its files by address, and here they come from the app.
    const files = { [`${HOME}pyodide.asm.wasm`]: [wasm, "application/wasm"], [`${HOME}stdlib.zip`]: [stdlib, "application/zip"] };
    const { fetch } = self;
    self.fetch = async (address) => {
      const [bytes, type] = files[address];
      return new Response(bytes, { headers: { "Content-Type": type } });
    };
    pyodide = await loadPyodide({
      createPyodideModule,
      indexURL: HOME,
      stdLibURL: `${HOME}stdlib.zip`,
      lockFileContents: { info: { abi_version: "2026_0", arch: "wasm32", platform: "emscripten_5_0_3", python: "3.14.2", version: "1" }, packages: {} },
      packageBaseUrl: HOME,
    });
    self.fetch = fetch;
    unpack(tables);
    pyodide.FS.writeFile(`${pyodide.runPython("import site; site.getsitepackages()[0]")}/karui.py`, KARUI_PY);
    karui = pyodide.pyimport("karui");
  },
  charts({ archive }) {
    unpack(archive);
    karui.use_charts();
  },
  put({ name, bytes }) {
    karui.put(name, pyodide.toPy(new Uint8Array(bytes)));
  },
  describe({ name }) {
    return karui.describe(name);
  },
  async run({ code }) {
    const result = await karui.run(code);
    return result.toJs({ dict_converter: Object.fromEntries });
  },
};

onmessage = ({ ports: [port] }) => {
  port.onmessage = async ({ data: { type, ...request } }) => {
    try {
      port.postMessage({ result: await requests[type](request) });
    } catch (error) {
      port.postMessage({ error: String(error?.message ?? error) });
    }
  };
};
