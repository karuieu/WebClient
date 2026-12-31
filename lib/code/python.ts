export type Bytes = Uint8Array<ArrayBuffer>;

export interface PythonResult {
  output: string;
  error: string;
  charts: Bytes[];
  files: { name: string; bytes: Bytes }[];
}

export interface Python {
  put: (name: string, bytes: Bytes) => Promise<void>;
  describe: (name: string) => Promise<string>;
  /** `onDownload` gets 0 to 1 while the part that draws charts is on its way. */
  run: (code: string, onDownload: (done: number) => void) => Promise<PythonResult>;
  close: () => void;
}

export type OpenPython = (options: { signal?: AbortSignal; onDownload: (done: number) => void }) => Promise<Python>;

export class PythonError extends Error {}

let open: OpenPython | null = null;

// Only a page that can serve the sandbox sets this. The other apps built from this code run without Python, and then
// they neither offer the tool to the model nor take the files that need it.
export function setPython(opener: OpenPython): void {
  open = opener;
}

export function python(): OpenPython | null {
  return open;
}
