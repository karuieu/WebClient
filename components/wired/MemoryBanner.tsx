"use client";

import * as React from "react";
import { useToast } from "@/components/Toast";
import { AnnouncementBanner } from "@/components/app/AnnouncementBanner";
import {
  dismissMemoryLayoutNotice,
  isMemoryRefreshRunning,
  memoryLayoutNoticeDue,
  onMemoryRefreshRunning,
  updateMemoryLayout,
} from "@/lib/chat/memory";

// `waiting` holds the update notice back while an admin announcement is open, because both float in the same spot.
export function MemoryBanner({ waiting }: { waiting: boolean }): React.JSX.Element {
  const { showSuccess, showError, showOngoing } = useToast();
  const running = React.useSyncExternalStore(onMemoryRefreshRunning, isMemoryRefreshRunning, () => false);
  const [due, setDue] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    memoryLayoutNoticeDue().then(
      (next) => {
        if (active) setDue(next);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, []);

  React.useEffect(() => {
    if (!running) return;
    return showOngoing("Updating your memory");
  }, [running, showOngoing]);

  const close = (): void => {
    dismissMemoryLayoutNotice();
    setDue(false);
  };

  return (
    <AnnouncementBanner
      announcement={{
        title: "Memory got an update",
        message:
          "Memory now sorts what it keeps into clearer files. Update yours now, or later in Workspace → Memory.",
        action: {
          label: "Update now",
          onSelect: () =>
            void updateMemoryLayout().then(
              () => showSuccess("Memory updated"),
              (error: unknown) =>
                showError(error instanceof Error ? error.message : "Couldn't update memory"),
            ),
        },
      }}
      open={due && !running && !waiting}
      onDismiss={close}
    />
  );
}
