"use client";

import * as React from "react";
import katex from "katex";
import "katex/dist/katex.min.css";
import { type FormulaProps, FormulaSource } from "@/components/app/chat/Formula";
import { cx } from "@/lib/ui/cx";
import { SideScroll } from "@/components/app/chat/SideScroll";

/** Letters change width when their font arrives, so the first formula waits for the fonts almost every formula uses. */
export async function loadFonts(): Promise<void> {
  await Promise.allSettled(
    ["1em KaTeX_Main", "italic 1em KaTeX_Math", "1em KaTeX_Size1", "1em KaTeX_Size2"].map((font) => document.fonts.load(font)),
  );
}

// The text comes from a model that reads other people's pages: `trust` off leaves out links, images and HTML, and the
// size limits stop one formula from covering the screen or freezing the page. `strict` would log the formula.
function typeset(tex: string, displayMode: boolean): string | null {
  try {
    return katex.renderToString(tex, { displayMode, trust: false, strict: "ignore", maxSize: 20, maxExpand: 500 });
  } catch {
    return null;
  }
}

export function TypesetFormula({ source, display = false }: FormulaProps): React.JSX.Element {
  const html = React.useMemo(() => typeset(source.slice(2, -2), display), [source, display]);
  if (html === null) return <FormulaSource source={source} display={display} />;

  // Copying and quoting take the LaTeX from the hidden source: the letters KaTeX places by hand would come out shuffled.
  const formula = (
    <span className={cx("relative", display && "block w-fit min-w-full [&_.katex-display]:m-0")}>
      <span aria-hidden="true" className="absolute size-px overflow-hidden whitespace-pre [clip-path:inset(50%)]">
        {source}
      </span>
      <span className="select-none" dangerouslySetInnerHTML={{ __html: html }} />
    </span>
  );
  return display ? <SideScroll className="my-5 overflow-y-hidden">{formula}</SideScroll> : formula;
}
