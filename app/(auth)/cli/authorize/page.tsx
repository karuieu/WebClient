"use client";

import { useState, type ReactElement } from "react";
import { useSession } from "@/components/SessionProvider";
import { CliAuthorizeView } from "@/components/auth/CliAuthorizeView";
import { StatusView } from "@/components/auth/StatusView";
import { LOGIN_FOR_CLI_PATH } from "@/lib/account/afterLogin";
import { API_URL, JSON_HEADERS, apiFetch } from "@/lib/core/api";

type Approval = { status: "ready"; error?: string } | { status: "submitting" } | { status: "approved" };

const APPROVAL_ERROR = "Couldn't approve sign-in. Please try again.";

function approvalError(status: number): string {
  if (status === 400) {
    return "Check the code in your terminal. If it has expired or was already used, start a new CLI sign-in.";
  }
  if (status === 429) return "Too many attempts. Wait a few minutes and try again.";
  return APPROVAL_ERROR;
}

// A stable callback ref runs once, on mount. An inline one would take focus back on every render.
function focusOnMount(node: HTMLDivElement | null): void {
  node?.focus();
}

function ApprovalForm({ email }: { email: string }): ReactElement {
  const { refreshUser } = useSession();
  const [code, setCode] = useState("");
  const [approval, setApproval] = useState<Approval>({ status: "ready" });
  const userCode = code.replace(/[\s-]/g, "").toUpperCase();

  async function approve(): Promise<void> {
    if (!userCode || approval.status !== "ready") return;
    setApproval({ status: "submitting" });
    try {
      const response = await apiFetch(`${API_URL}/api/auth/cli/device/authorize`, {
        method: "POST",
        headers: JSON_HEADERS,
        credentials: "include",
        redirect: "error",
        body: JSON.stringify({ user_code: userCode }),
      });
      if (response.status === 204) {
        setCode("");
        setApproval({ status: "approved" });
        return;
      }
      if (response.status === 401) void refreshUser();
      setApproval({ status: "ready", error: approvalError(response.status) });
    } catch {
      setApproval({ status: "ready", error: APPROVAL_ERROR });
    }
  }

  if (approval.status === "approved") {
    return (
      <div tabIndex={-1} ref={focusOnMount} data-focus="within">
        <StatusView label="Karui CLI" state="success" title="Sign-in approved." text="Return to your terminal to continue." />
      </div>
    );
  }

  return (
    <CliAuthorizeView
      email={email}
      code={code}
      error={approval.status === "ready" ? approval.error : undefined}
      submitting={approval.status === "submitting"}
      canApprove={Boolean(userCode)}
      onChange={(value) => {
        setCode(value);
        setApproval({ status: "ready" });
      }}
      onApprove={() => void approve()}
    />
  );
}

export default function CliAuthorizePage(): ReactElement {
  const { isInitialized, isLoggedIn, sessionVerified, user } = useSession();

  if (!isInitialized || !sessionVerified) {
    return <StatusView label="Karui CLI" state="working" title="Checking your session…" />;
  }

  if (!isLoggedIn || !user) {
    return (
      <StatusView
        label="Karui CLI"
        state="error"
        title="Sign in to approve the CLI."
        text="After signing in, enter the one-time code shown in your terminal."
        action={{ href: LOGIN_FOR_CLI_PATH, label: "Sign in" }}
      />
    );
  }

  return <ApprovalForm key={user.id} email={user.email} />;
}
