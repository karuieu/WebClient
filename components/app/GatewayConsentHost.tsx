"use client";

import * as React from "react";
import { Button } from "@/components/kit/Button";
import { Dialog } from "@/components/kit/Dialog";
import { ArrowUpRight } from "@/components/kit/icons";
import { setGatewayConsentHandler } from "@/lib/enclave/gatewayConsent";
import { releaseNotesUrl } from "@/lib/enclave/phalaGateway";

type Pending = { composeHash: string; resolve: (send: boolean) => void };

export function GatewayConsentHost(): React.JSX.Element {
  const [queue, setQueue] = React.useState<Pending[]>([]);
  const current = queue[0];
  // Leaving the app with the dialog open must still answer, or the send would wait forever.
  const unanswered = React.useRef(new Set<Pending>());

  React.useEffect(() => {
    const waiting = unanswered.current;
    setGatewayConsentHandler(
      (composeHash) =>
        new Promise<boolean>((resolve) => {
          const pending = { composeHash, resolve };
          waiting.add(pending);
          setQueue((q) => [...q, pending]);
        }),
    );
    return () => {
      setGatewayConsentHandler(null);
      waiting.forEach((pending) => pending.resolve(false));
      waiting.clear();
    };
  }, []);

  const answer = (send: boolean) => {
    if (!current) return;
    current.resolve(send);
    unanswered.current.delete(current);
    setQueue((q) => q.slice(1));
  };

  return (
    <Dialog
      open={Boolean(current)}
      onClose={() => answer(false)}
      title="Phala updated its gateway"
      description="We haven't reviewed the new version yet. Your browser confirmed that it's Phala's and runs on genuine secure hardware, but we can't vouch for how it handles your messages. You can check it yourself or wait for our review."
      footer={
        <>
          <Button variant="secondary" onClick={() => answer(true)}>
            Send anyway
          </Button>
          <Button data-autofocus onClick={() => answer(false)}>
            Don&apos;t send
          </Button>
        </>
      }
    >
      {current && (
        <a
          href={releaseNotesUrl(current.composeHash)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-[14px] font-medium text-fg underline-offset-4 hover:underline"
        >
          See what changed
          <ArrowUpRight className="size-3" />
        </a>
      )}
    </Dialog>
  );
}
