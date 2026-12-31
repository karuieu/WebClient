import type { Bytes, OpenPython, Python, PythonResult } from "@/lib/code/python";
import { PythonError } from "@/lib/code/python";
import { StoppedError } from "@/lib/core/errors";
import { type Fields, isFields } from "@/lib/core/json";

const HOME = "/python/";
const RUN_LIMIT_MS = 60_000;
const START_LIMIT_MS = 90_000;
const MEMORY_LIMIT = 1024 ** 3;
const TOUCH_MEMORY_LIMIT = 768 * 1024 ** 2;
const USES_CHARTS = /\bmatplotlib\b|\bplt\b|\.(plot|hist|boxplot)\b/;
const PNG = [0x89, 0x50, 0x4e, 0x47];
const MAX_TEXT = 20_000;

type Part = "worker.js" | "pyodide.wasm" | "stdlib.zip" | "tables.zip" | "charts.zip";

function partOf(manifest: Fields, part: Part): { path: string; size: number } {
  const entry = manifest[part];
  if (!isFields(entry) || typeof entry.path !== "string" || typeof entry.size !== "number") {
    throw new PythonError("Python isn't available right now.");
  }
  return { path: entry.path, size: entry.size };
}

async function load(path: string, signal: AbortSignal, onBytes: (count: number) => void): Promise<Bytes> {
  const response = await fetch(HOME + path, { signal });
  if (!response.ok || !response.body) throw new Error(`HTTP error ${response.status}`);
  const chunks: Bytes[] = [];
  const reader = response.body.getReader();
  for (let { done, value } = await reader.read(); !done && value; { done, value } = await reader.read()) {
    chunks.push(value);
    onBytes(value.length);
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}

async function loadParts<T extends Part>(
  manifest: Fields,
  names: T[],
  signal: AbortSignal,
  onDownload: (done: number) => void,
): Promise<Record<T, Bytes>> {
  const parts = names.map((name) => ({ name, ...partOf(manifest, name) }));
  const total = parts.reduce((sum, { size }) => sum + size, 0);
  let loaded = 0;
  const count = (bytes: number): void => {
    loaded += bytes;
    onDownload(Math.min(1, loaded / total));
  };
  const entries = await Promise.all(
    parts.map(async ({ name, path }) => [name, await load(path, signal, count)] as const),
  );
  return Object.fromEntries(entries) as Record<T, Bytes>;
}

function openFrame(): Promise<HTMLIFrameElement> {
  return new Promise((resolve) => {
    const frame = document.createElement("iframe");
    // Never add allow-same-origin here: the code would get the app's origin, key and chats.
    frame.setAttribute("sandbox", "allow-scripts");
    frame.src = `${HOME}sandbox.html`;
    frame.hidden = true;
    frame.title = "Python";
    frame.onload = () => resolve(frame);
    document.body.append(frame);
  });
}

// The code in the sandbox can send anything here, so nothing in a result is taken for what it should be.
function readResult(value: unknown): PythonResult {
  const fields = isFields(value) ? value : {};
  const text = (field: unknown): string => (typeof field === "string" ? field.slice(0, MAX_TEXT) : "");
  const isBytes = (item: unknown): item is Bytes => item instanceof Uint8Array && item.buffer instanceof ArrayBuffer;
  const list = (field: unknown): unknown[] => (Array.isArray(field) ? field : []);
  return {
    output: text(fields.output),
    error: text(fields.error),
    charts: list(fields.charts).filter(isBytes).filter((bytes) => PNG.every((byte, i) => bytes[i] === byte)),
    files: list(fields.files).flatMap((file) => {
      if (!isFields(file) || typeof file.name !== "string" || !isBytes(file.bytes)) return [];
      const name = file.name.replace(/^.*[/\\]/, "").replace(/\p{C}/gu, "").slice(-120);
      return name ? [{ name, bytes: file.bytes }] : [];
    }),
  };
}

export const openPython: OpenPython = async ({ signal, onDownload }) => {
  const closing = new AbortController();
  const { port1: port, port2: workerPort } = new MessageChannel();
  let frame: HTMLIFrameElement | null = null;
  let failed: Error | null = null;
  let fail: (error: Error) => void = () => {};
  const broken = new Promise<never>((_, reject) => {
    fail = (error) => {
      failed ??= error;
      reject(failed);
      close();
    };
  });
  broken.catch(() => {});

  const onStop = (): void => fail(new StoppedError());
  const onFrameMessage = ({ source, data }: MessageEvent): void => {
    if (frame && source === frame.contentWindow && data === "crashed") {
      fail(new PythonError("Python stopped working."));
    }
  };
  function close(): void {
    closing.abort();
    signal?.removeEventListener("abort", onStop);
    window.removeEventListener("message", onFrameMessage);
    port.close();
    frame?.remove();
  }

  const guarded = <T>(work: Promise<T>): Promise<T> => Promise.race([work, broken]);

  function ask(limitMs: number, request: Fields, transfer: Transferable[] = []): Promise<unknown> {
    if (failed) return Promise.reject(failed);
    const seconds = limitMs / 1000;
    const timer = setTimeout(() => fail(new PythonError(`Stopped after ${seconds} seconds.`)), limitMs);
    const answer = new Promise<unknown>((resolve, reject) => {
      port.onmessage = ({ data }: MessageEvent<unknown>) => {
        const { error, result } = isFields(data) ? data : { error: undefined, result: undefined };
        if (typeof error === "string") reject(new PythonError(error.slice(0, MAX_TEXT)));
        else resolve(result);
      };
      port.postMessage(request, transfer);
    });
    return guarded(answer).finally(() => clearTimeout(timer));
  }

  const download = async <T extends Part>(names: T[], onPart: (done: number) => void) => {
    try {
      const response = await fetch(`${HOME}manifest.json`, { signal: closing.signal, cache: "no-cache" });
      const manifest: unknown = await response.json();
      return await loadParts(isFields(manifest) ? manifest : {}, names, closing.signal, onPart);
    } catch (error) {
      if (failed) throw failed;
      if (error instanceof PythonError) throw error;
      throw new PythonError("Couldn't download Python. Check your connection and try again.", { cause: error });
    }
  };

  signal?.addEventListener("abort", onStop);
  window.addEventListener("message", onFrameMessage);
  if (signal?.aborted) onStop();

  try {
    const parts = await guarded(download(["worker.js", "pyodide.wasm", "stdlib.zip", "tables.zip"], onDownload));
    frame = await guarded(openFrame());
    frame.contentWindow?.postMessage(new TextDecoder().decode(parts["worker.js"]), "*", [workerPort]);
    const [wasm, stdlib, tables] = [parts["pyodide.wasm"], parts["stdlib.zip"], parts["tables.zip"]].map(({ buffer }) => buffer);
    const memoryLimit = matchMedia("(pointer: coarse)").matches ? TOUCH_MEMORY_LIMIT : MEMORY_LIMIT;
    await ask(START_LIMIT_MS, { type: "start", wasm, stdlib, tables, memoryLimit }, [wasm, stdlib, tables]);
  } catch (error) {
    close();
    throw error;
  }

  let drawsCharts = false;
  const running: Python = {
    put: async (name, bytes) => {
      await ask(RUN_LIMIT_MS, { type: "put", name, bytes });
    },
    describe: async (name) => String(await ask(RUN_LIMIT_MS, { type: "describe", name })),
    run: async (code, onChartsDownload) => {
      if (!drawsCharts && USES_CHARTS.test(code)) {
        const archive = (await guarded(download(["charts.zip"], onChartsDownload)))["charts.zip"].buffer;
        await ask(START_LIMIT_MS, { type: "charts", archive }, [archive]);
        drawsCharts = true;
      }
      return readResult(await ask(RUN_LIMIT_MS, { type: "run", code }));
    },
    close,
  };
  return running;
};
