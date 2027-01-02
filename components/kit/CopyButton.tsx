"use client";

import * as React from "react";
import { Button } from "@/components/kit/Button";
import { Check, Copy } from "@/components/kit/icons";
import { useCopied } from "@/components/kit/useCopied";

export function CopyButton({ text, className }: { text: string; className?: string }): React.JSX.Element {
  const [copied, markCopied] = useCopied();

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      markCopied();
    } catch {}
  };

  return (
    <Button variant="secondary" onClick={copy} className={className}>
      {copied ? <Check /> : <Copy />}
      {copied ? "Copied" : "Copy"}
    </Button>
  );
}
