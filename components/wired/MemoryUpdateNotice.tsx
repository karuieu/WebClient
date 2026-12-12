"use client";

import * as React from "react";
import { useToast } from "@/components/Toast";
import { AnnouncementBanner } from "@/components/app/AnnouncementBanner";
import { dismissMemoryLayoutNotice, memoryLayoutNoticeDue, updateMemoryLayout } from "@/lib/chat/memory";

// Waits while an admin announcement is open: both float in the same spot.
export function MemoryUpdateNotice({ waiting }: { waiting: boolean }): React.JSX.Element {
  const { showSuccess, showError } = useToast();
  const [due, setDue] = React.useState(false);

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

  const close = (): void => {
    dismissMemoryLayoutNotice();
    setDue(false);
  };

  return (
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
      open={due && !waiting}
      onDismiss={close}
    />
  );
}
