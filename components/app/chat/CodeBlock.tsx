"use client";

import * as React from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, Copy } from "@/components/kit/icons";
import { HighlightedCode } from "@/components/app/chat/HighlightedCode";
import { knownCodeLanguage } from "@/lib/ui/codeLanguages";

export function CodeBlock({ language, code }: { language?: string; code: string }): React.JSX.Element {
  const [copied, setCopied] = React.useState(false);
  const label = language ? (knownCodeLanguage(language) ?? language) : "Code";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {}
  };

  return (
    <div className="my-5 overflow-hidden rounded-2xl border border-line bg-surface">
      <div className="flex h-10 items-center justify-between border-b border-line pl-4 pr-1.5">
        <span className="text-label text-muted">{label}</span>
        <button
          type="button"
          onClick={copy}
          aria-label={copied ? "Copied" : "Copy code"}
          className="flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-2.5 font-mono text-[11px] text-muted transition-colors duration-150 hover:bg-surface-2 hover:text-fg"
        >
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={copied ? "done" : "copy"}
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.8 }}
              transition={{ type: "spring", bounce: 0, duration: 0.25 }}
              className="grid place-items-center"
            >
              {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            </motion.span>
          </AnimatePresence>
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <div className="px-4 py-3.5 font-mono text-[13px] leading-[1.7]">
        <HighlightedCode language={language}>{code}</HighlightedCode>
      </div>
    </div>
  );
}
