"use client";

import { useEffect, useState } from "react";
import { StatusView } from "@/components/auth/StatusView";
import { APP_STATE_PREFIX, SIGN_IN_CHANNEL, desktopCallback } from "@/lib/connectors/mcpOAuth";

type Status = "working" | "success" | "error";

// The sign-in window lands here; the code goes to the tab holding the PKCE verifier, and the address is
// cleared so it doesn't stay in history.
export default function ConnectorCallbackPage(): React.JSX.Element {
  const [status, setStatus] = useState<Status>("working");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const desktop = desktopCallback(params);
    if (desktop) {
      window.location.replace(desktop);
      return;
    }
    if (params.get("state")?.startsWith(APP_STATE_PREFIX)) {
      window.location.replace(`karui://connectors/callback?${params}`);
      return;
    }
    const channel = new BroadcastChannel(SIGN_IN_CHANNEL);
    channel.postMessage({
      state: params.get("state"),
      code: params.get("code"),
      error: params.get("error"),
      description: params.get("error_description"),
    });
    channel.close();
    window.history.replaceState(null, "", window.location.pathname);
    setStatus(params.get("code") ? "success" : "error");
    window.close();
  }, []);

  let title = "Sign-in didn't finish";
  if (status === "working") title = "Finishing sign-in…";
  else if (status === "success") title = "You're signed in";

  return (
    <StatusView
      state={status}
      title={title}
      text={status === "working" ? null : "You can close this window and go back to Karui."}
    />
  );
}
