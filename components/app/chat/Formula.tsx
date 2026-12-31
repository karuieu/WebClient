"use client";

import * as React from "react";
import { cx } from "@/lib/ui/cx";

export interface FormulaProps {
  /** The formula with the marks around it, as the model wrote it. */
  source: string;
  display?: boolean;
}

export function FormulaSource({ source, display }: FormulaProps): React.JSX.Element {
  return (
    <code className={cx("whitespace-pre-wrap font-mono text-[0.86em]", display && "my-5 block")}>{source}</code>
  );
}

const TypesetFormula = React.lazy(async () => {
  try {
    const { TypesetFormula, loadFonts } = await import("@/components/app/chat/TypesetFormula");
    await loadFonts();
    return { default: TypesetFormula };
  } catch {
    return { default: FormulaSource };
  }
});

export const Formula = React.memo(function Formula(props: FormulaProps) {
  return (
    <React.Suspense fallback={<span className="opacity-0"><FormulaSource {...props} /></span>}>
      <TypesetFormula {...props} />
    </React.Suspense>
  );
});
