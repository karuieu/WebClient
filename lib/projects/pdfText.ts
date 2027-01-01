type PdfJs = typeof import("pdfjs-dist");

let pdfjs: Promise<PdfJs> | null = null;

// pdf.js loads only when a PDF is added, and its worker is bundled as an app file so worker-src 'self' still
// holds.
function loadPdfJs(): Promise<PdfJs> {
  pdfjs ??= import("pdfjs-dist").then((mod) => {
    mod.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url)
      .toString();
    return mod;
  });
  return pdfjs;
}

export async function extractPdfText(file: File): Promise<string> {
  return joinPages(await extractPdfPages(file));
}

export function joinPages(pages: string[]): string {
  return pages.filter(Boolean).join("\n\n");
}

/** The text of every page in order, empty for a page without any. */
export async function extractPdfPages(file: File): Promise<string[]> {
  const pdfjsLib = await loadPdfJs();
  const task = pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), disableFontFace: true });
  try {
    const doc = await task.promise;
    const pages: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      let text = "";
      for (const item of content.items) {
        if (!("str" in item)) continue;
        text += item.str + (item.hasEOL ? "\n" : "");
      }
      pages.push(text.trim());
      page.cleanup();
    }
    return pages;
  } finally {
    await task.destroy();
  }
}
