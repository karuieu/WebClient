"use client";

import * as React from "react";
import { Button } from "@/components/kit/Button";
import { cx } from "@/lib/ui/cx";

export type InstructionsSettingsProps = {
  /** Null until the saved instructions are loaded; the editor stays locked so it can't save over a document it never read. */
  instructions: string | null;
  loadError?: string;
  max: number;
  saving?: boolean;
  onSave: (text: string) => void;
};

export function InstructionsSettings({ instructions, loadError, max, saving, onSave }: InstructionsSettingsProps): React.JSX.Element {
  const [text, setText] = React.useState(instructions ?? "");
  React.useEffect(() => setText(instructions ?? ""), [instructions]);
  const over = text.length > max;
  const locked = instructions === null;

  return (
    <div>
      <label htmlFor="settings-instructions" className="sr-only">
        Custom instructions
      </label>
      <textarea
        id="settings-instructions"
        data-focus="within"
        rows={10}
        disabled={locked}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="I'm a product designer in Poznań. Keep answers short, use metric units, and skip the pleasantries."
        className="w-full resize-y rounded-2xl border border-line-strong bg-bg px-4 py-3.5 text-[15px] leading-relaxed outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-subtle focus:border-fg focus:shadow-[0_0_0_3px_var(--line)]"
      />
      <div className="mt-3 flex items-center justify-between gap-3 pl-1">
        {loadError ? (
          <span role="alert" className="text-[13px] text-danger">
            {loadError}
          </span>
        ) : (
          <span className={cx("font-mono text-[11.5px] tabular-nums", over ? "text-danger" : "text-muted")} aria-live="polite">
            {text.length} / {max}
          </span>
        )}
        <Button loading={saving} disabled={locked || text === instructions || over} onClick={() => onSave(text.trim())}>
          Save
        </Button>
      </div>
    </div>
  );
}
