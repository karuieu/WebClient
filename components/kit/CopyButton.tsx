"use client";

import * as React from "react";
import { Button } from "@/components/kit/Button";
import { Check, Copy } from "@/components/kit/icons";

export function CopyButton({ text, className }: { text: string; className?: string }): React.JSX.Element {
  const [copied, setCopied] = React.useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {}
  };

  return (
    <Button variant="secondary" onClick={copy} className={className}>
      {copied ? <Check /> : <Copy />}
      {copied ? "Copied" : "Copy"}
    </Button>
  );
}
