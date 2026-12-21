"use client";

import { useEffect } from "react";
import { LANDING_URL } from "@/app/siteUrl";
import { AuthShell } from "@/components/auth/AuthShell";
import { SystemState } from "@/components/app/SystemState";
import { Button, ButtonLink } from "@/components/kit/Button";

interface ErrorPageProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function Error({ error, reset }: ErrorPageProps): React.JSX.Element {
  useEffect(() => {
    console.error("[karui] route error:", error);
  }, [error]);

  const digest = error.digest;

  return (
    <AuthShell>
      <SystemState
        title="This page"
        titleMuted="didn't load."
        text={digest
          ? "Something broke while rendering it. Your chats and keys are stored separately, so trying again is safe. If it keeps happening, quote the reference below."
          : "Something broke while rendering it. Your chats and keys are stored separately, so trying again is safe."}
        detail={digest ? { caption: "Reference", value: digest } : null}
        actions={
          <>
            <Button size="lg" onClick={reset}>
              Try again
            </Button>
            <ButtonLink href={LANDING_URL} size="lg" variant="secondary">
              Home
            </ButtonLink>
          </>
        }
      />
    </AuthShell>
  );
}
