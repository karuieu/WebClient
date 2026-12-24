"use client";

import { useState, type ReactElement } from "react";
import { useSession } from "@/components/SessionProvider";
import { DeviceAuthorizeView } from "@/components/auth/DeviceAuthorizeView";
import { StatusView } from "@/components/auth/StatusView";
import { API_URL, JSON_HEADERS, apiFetch } from "@/lib/core/api";

// What the backend lets each token do; a change to its allowed routes has to change this list.
const PERMISSIONS = {
  cli: [
    "Use your plan’s allowance, and your credits once it runs out",
    "Send messages to AI models",
    "Search the web and open pages through Karui’s enclave",
    "See your plan, usage limits and available models",
  ],
  desktop: [
    "Read, save and delete your chats, projects, memory, skills and custom instructions, which it can open only after you enter your password in the app",
    "Change your settings and manage your plan and credits. Sensitive changes also ask for your password or a code",
    "Use your plan’s allowance, and your credits once it runs out",
    "Send messages to AI models",
    "Search the web, open pages and sign in to the apps you connect through Karui’s enclave",
    "See your email, name, plan, usage limits and available models",
  ],
};

type DeviceApp = keyof typeof PERMISSIONS;

// The backend takes a request without a name for the CLI's, and one from before the desktop app refuses a name.
const DEVICE_APP: Record<DeviceApp, { app?: DeviceApp }> = { cli: {}, desktop: { app: "desktop" } };

type Approval = { status: "ready"; error?: string } | { status: "submitting" } | { status: "approved" };

const APPROVAL_ERROR = "Couldn't authorize access. Please try again.";

function approvalError(status: number): string {
  if (status === 400) {
    return "Check the code. If it has expired or was already used, start again to get a new one.";
  }
  if (status === 429) return "Too many attempts. Wait a few minutes and try again.";
  return APPROVAL_ERROR;
}

// A stable callback ref runs once, on mount. An inline one would take focus back on every render.
function focusOnMount(node: HTMLDivElement | null): void {
  node?.focus();
}

function ApprovalForm({ app, email }: { app: DeviceApp; email: string }): ReactElement {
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
        body: JSON.stringify({ user_code: userCode, ...DEVICE_APP[app] }),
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
        <StatusView state="success" title="Access granted." text="Return to where you got the code to continue." />
      </div>
    );
  }

  return (
    <DeviceAuthorizeView
      email={email}
      permissions={PERMISSIONS[app]}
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

export function DeviceAuthorize({ app, loginPath }: { app: DeviceApp; loginPath: string }): ReactElement {
  const { isInitialized, isLoggedIn, sessionVerified, user } = useSession();

  if (!isInitialized || !sessionVerified) {
    return <StatusView state="working" title="Checking your session…" />;
  }

  if (!isLoggedIn || !user) {
    return (
      <StatusView
        state="error"
        title="Sign in to authorize access."
        text="After signing in, enter your one-time code."
        action={{ href: loginPath, label: "Sign in" }}
      />
    );
  }

  return <ApprovalForm key={user.id} app={app} email={user.email} />;
}
