import { type Bytes, type OpenPython, type Python, PythonError, type PythonResult } from "@/lib/code/python";
import { StoppedError } from "@/lib/core/errors";
import { bytesToBase64 } from "@/lib/account/crypto";
import { packData } from "@/lib/messages/dataFiles";
import { fitsInMessage, MAX_IMAGES_PER_MESSAGE } from "@/lib/messages/vision";

export interface CodeFile {
  name: string;
  open: () => Promise<Bytes>;
}

export interface MadeFile {
  id: string;
  name: string;
  size: number;
}

export interface CodeRun {
  output: string;
  error: string;
  charts: MadeFile[];
  files: MadeFile[];
  // What the answer had no room for.
  left: string[];
}

export interface CodeSession {
  files: string[];
  /** Rejects with PythonError when Python can't start at all. */
  run: (code: string, onDownload: (done: number) => void) => Promise<CodeRun>;
  close: () => void;
}

const nothing: PythonResult = { output: "", error: "", charts: [], files: [] };

/** `keep` holds a chart or a file, as a data: URL, until the answer is saved. */
export function codeSession({ open, files, keep, signal }: {
  open: OpenPython;
  files: CodeFile[];
  keep: (id: string, data: string) => void;
  signal?: AbortSignal;
}): CodeSession {
  let python: Python | null = null;
  let charts = 0;
  let kept = 0;

  const start = async (onDownload: (done: number) => void): Promise<Python> => {
    const started = await open({ signal, onDownload });
    try {
      for (const file of files) await started.put(file.name, await file.open());
      return started;
    } catch (error) {
      started.close();
      if (error instanceof StoppedError) throw error;
      throw new PythonError(error instanceof Error ? error.message : "The files couldn't be opened.");
    }
  };

  const make = (name: string, size: number, data: string): MadeFile | null => {
    if (kept >= MAX_IMAGES_PER_MESSAGE || !fitsInMessage(data)) return null;
    kept++;
    const id = crypto.randomUUID();
    keep(id, data);
    return { id, name, size };
  };

  const collect = async (result: PythonResult): Promise<CodeRun> => {
    const run: CodeRun = { output: result.output, error: result.error, charts: [], files: [], left: [] };
    for (const chart of result.charts) {
      const name = `chart-${++charts}.png`;
      const made = make(name, chart.length, `data:image/png;base64,${bytesToBase64(chart)}`);
      if (made) run.charts.push(made);
      else run.left.push(name);
    }
    for (const { name, bytes } of result.files) {
      const made = make(name, bytes.length, await packData(bytes));
      if (made) run.files.push(made);
      else run.left.push(name);
    }
    return run;
  };

  return {
    files: files.map(({ name }) => name),
    run: async (code, onDownload) => {
      python ??= await start(onDownload);
      try {
        return await collect(await python.run(code, onDownload));
      } catch (error) {
        python.close();
        python = null;
        if (!(error instanceof PythonError)) throw error;
        return collect({ ...nothing, error: `${error.message} The variables from earlier runs are gone.` });
      }
    },
    close: () => python?.close(),
  };
}
