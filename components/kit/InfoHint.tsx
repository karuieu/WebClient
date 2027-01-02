"use client";

import type * as React from "react";
import { Popover } from "@base-ui/react/popover";
import { menuStyles, popupPosition } from "@/components/kit/menuStyles";
import { cx } from "@/lib/ui/cx";

type InfoHintProps = { label: string; children: React.ReactNode; className?: string };

export function InfoHint({ label, children, className }: InfoHintProps): React.JSX.Element {
  return (
    <Popover.Root>
      <Popover.Trigger
        aria-label={label}
        className={cx(
          "flex size-11 shrink-0 cursor-pointer select-none items-center justify-center rounded-full text-muted transition-colors duration-150 hover:bg-surface hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg",
          className,
        )}
      >
        <span
          aria-hidden="true"
          className="grid size-5 place-items-center rounded-full border border-line-strong text-[12px] font-medium"
        >
          ?
        </span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          align="start"
          collisionAvoidance={{ fallbackAxisSide: "none" }}
          {...popupPosition}
          className="z-[90]"
        >
          <Popover.Popup
            data-focus="within"
            className={cx(
              menuStyles.panel,
              menuStyles.motion,
              "max-h-(--available-height) w-[min(20rem,var(--available-width))] overflow-y-auto p-4 text-[13px] leading-relaxed text-muted",
            )}
          >
            {children}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
