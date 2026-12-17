"use client";

import * as React from "react";
import { useToast } from "@/components/Toast";
import { AnnouncementBanner } from "@/components/app/AnnouncementBanner";
import { EnclaveDialog } from "@/components/app/chat/EnclavePanel";
import { showChatEnclave } from "@/components/wired/messageView";
import { helperVerification } from "@/lib/chat/helperPhases";
import {
  dismissMemoryLayoutNotice,
  isMemoryRefreshRunning,
  memoryLayoutNoticeDue,
  onMemoryRefreshRunning,
  updateMemoryLayout,
} from "@/lib/chat/memory";
import { HELPER_PROVIDER } from "@/lib/models/providers";

// `waiting` holds the update notice back while an admin announcement is open, because both float in the same spot.
export function MemoryBanner({ waiting }: { waiting: boolean }): React.JSX.Element {
  const { showSuccess, showError, showOngoing } = useToast();
  const running = React.useSyncExternalStore(onMemoryRefreshRunning, isMemoryRefreshRunning, () => false);
  const [due, setDue] = React.useState(false);
  const [checking, setChecking] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    memoryLayoutNoticeDue().then(
      (next) => active && setDue(next),
      () => {},
    );
    return () => {
      active = false;
    };
  }, []);

  React.useEffect(() => {
    if (!running) return;
    return showOngoing("Updating your memory", {
      label: "See the enclave",
      onSelect: () => {
        if (!showChatEnclave()) setChecking(true);
      },
    });
  }, [running, showOngoing]);

  const close = (): void => {
    dismissMemoryLayoutNotice();
    setDue(false);
  };

  return (
    <>
      <EnclaveDialog verify={() => helperVerification(HELPER_PROVIDER)} open={checking} onClose={() => setChecking(false)} />
      <AnnouncementBanner
        announcement={{
          title: "Memory got an update",
          message: "Memory now sorts what it keeps into clearer files. Update yours now, or later in Workspace → Memory.",
          action: {
            label: "Update now",
            onSelect: () =>
              void updateMemoryLayout().then(
                () => showSuccess("Memory updated"),
                (error: unknown) => showError(error instanceof Error ? error.message : "Couldn't update memory"),
              ),
          },
        }}
        open={due && !running && !waiting}
        onDismiss={close}
      />
    </>
  );
}
