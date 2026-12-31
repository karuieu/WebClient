"use client";

import type * as React from "react";
import { Button } from "@/components/kit/Button";
import { Copy } from "@/components/kit/icons";

export type SharedLink = {
  id: string;
  title: string;
  disabled: boolean;
  expiresAt: string | null;
  link: string | null;
};

export type SharedLinkActions = {
  busy: { id: string; action: "update" | "turn-off" } | null;
  onCopy: (link: string) => void;
  onUpdate: (id: string) => void;
  onTurnOff: (id: string) => void;
};

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

function status({ disabled, expiresAt }: SharedLink): string {
  if (disabled) return "Turned off by Karui";
  return expiresAt ? `Expires ${day.format(new Date(expiresAt))}` : "No expiry";
}

export function SharedLinks({ links, busy, onCopy, onUpdate, onTurnOff }: SharedLinkActions & {
  links: SharedLink[];
}): React.JSX.Element {
  return (
    <ul className="divide-y divide-line">
      {links.map((shared) => {
        const { id, title, disabled, link } = shared;
        const doing = busy?.id === id ? busy.action : null;
        return (
          <li key={id} className="flex min-h-16 flex-wrap items-center justify-end gap-1 py-2.5 pl-4 pr-2">
            <div className="mr-2 min-w-0 flex-1 basis-48">
              <p className="truncate text-[14px] font-medium tracking-[-0.01em]">{title}</p>
              <p className="mt-0.5 truncate font-mono text-[11.5px] text-muted">{status(shared)}</p>
            </div>
            <div className="flex items-center gap-1">
              {link && !disabled && (
                <Button
                  variant="ghost"
                  className="px-3"
                  loading={doing === "update"}
                  title="Show the chat as it is now"
                  onClick={() => onUpdate(id)}
                >
                  Update
                </Button>
              )}
              <Button variant="ghost" className="px-3" loading={doing === "turn-off"} onClick={() => onTurnOff(id)}>
                {disabled ? "Remove" : "Turn off"}
              </Button>
              {link && !disabled && (
                <Button variant="secondary" onClick={() => onCopy(link)}>
                  <Copy className="size-3.5" />
                  Copy
                </Button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
