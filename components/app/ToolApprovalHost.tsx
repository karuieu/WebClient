"use client";

import * as React from "react";
import { Button } from "@/components/kit/Button";
import { Dialog } from "@/components/kit/Dialog";
import { setToolApprovalHandler, type ToolApprovalRequest, toolSummary } from "@/lib/connectors/toolApproval";

type Pending = ToolApprovalRequest & { resolve: (ok: boolean) => void };

export function ToolApprovalHost(): React.JSX.Element {
  const [queue, setQueue] = React.useState<Pending[]>([]);
  const current = queue[0];
  // Leaving the app with the dialog open must still answer, or the send would wait forever.
  const unanswered = React.useRef(new Set<Pending>());

  const settle = React.useCallback((pending: Pending, ok: boolean) => {
    pending.resolve(ok);
    unanswered.current.delete(pending);
    setQueue((q) => q.filter((p) => p !== pending));
  }, []);

  React.useEffect(() => {
    const waiting = unanswered.current;
    setToolApprovalHandler((request, signal) =>
      new Promise<boolean>((resolve) => {
        const pending = { ...request, resolve };
        waiting.add(pending);
        setQueue((q) => [...q, pending]);
        signal?.addEventListener("abort", () => settle(pending, false), { once: true });
      })
    );
    return () => {
      setToolApprovalHandler(null);
      waiting.forEach((pending) => pending.resolve(false));
      waiting.clear();
    };
  }, [settle]);

  const answer = (ok: boolean) => {
    if (current) settle(current, ok);
  };

  const args = current ? JSON.stringify(current.args, null, 2) : "";
  const summary = current?.description ? toolSummary(current.description) : "";

  return (
    <Dialog
      open={Boolean(current)}
      onClose={() => answer(false)}
      title={current ? `Let Karui use ${current.tool}?` : ""}
      description={current
        ? `This can change something in ${current.connector}. Nothing happens until you allow it.`
        : undefined}
      footer={
        <>
          <Button variant="secondary" onClick={() => answer(false)}>
            Don&apos;t allow
          </Button>
          <Button data-autofocus onClick={() => answer(true)}>
            Allow
          </Button>
        </>
      }
    >
      {current && (
        <>
          {summary && <p className="text-pretty text-[13.5px] leading-relaxed text-muted">{summary}</p>}
          {args !== "{}" && (
            <pre className="mt-3 max-h-56 overflow-auto rounded-xl bg-surface p-3 font-mono text-[11.5px] leading-relaxed text-fg/85">
              {args}
            </pre>
          )}
        </>
      )}
    </Dialog>
  );
}
