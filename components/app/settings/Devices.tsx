"use client";

import * as React from "react";
import { AnimatePresence, motion } from "motion/react";
import { Group } from "@/components/app/settings/Layout";
import { Button } from "@/components/kit/Button";
import { Dialog } from "@/components/kit/Dialog";
import { Laptop, LogOut, Monitor, Smartphone, Tablet, Terminal } from "@/components/kit/icons";
import type { Device } from "@/lib/account/devices";

const APP_NAMES: Record<Exclude<Device["app"], "web">, string> = {
  android: "Karui for Android",
  ios: "Karui for iOS",
  cli: "Karui CLI",
  desktop: "Karui for desktop",
};

const HARDWARE_NAMES: Record<string, string> = { iOS: "iPhone", iPadOS: "iPad" };

export function deviceName({ app, browser, os }: Device): string {
  if (app !== "web") return APP_NAMES[app];
  const place = HARDWARE_NAMES[os] ?? os;
  if (browser && place) return `${browser} on ${place}`;
  return browser || place || "Unknown browser";
}

function DeviceIcon({ app, os }: Device): React.JSX.Element {
  const className = "size-[18px]";
  if (app === "cli") return <Terminal className={className} />;
  if (app === "desktop") return <Monitor className={className} />;
  if (os === "iPadOS") return <Tablet className={className} />;
  if (app !== "web" || os === "iOS" || os === "Android") return <Smartphone className={className} />;
  return <Laptop className={className} />;
}

function formatDay(iso: string, timeZone?: string): string {
  const date = new Date(iso);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: sameYear ? undefined : "numeric",
    timeZone,
  });
}

function lastUsed({ last_used_on }: Device): string {
  const today = last_used_on === new Date().toISOString().slice(0, 10);
  return `Last used ${today ? "today" : formatDay(last_used_on, "UTC")}`;
}

function DeviceRow({ device, onSignOut }: { device: Device; onSignOut: () => void }) {
  return (
    <div className="flex min-h-[4.25rem] items-center gap-3 px-4 py-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-surface text-muted ring-1 ring-inset ring-line">
        <DeviceIcon {...device} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-pretty text-[14.5px] font-medium tracking-[-0.01em]">{deviceName(device)}</p>
        {device.current ? (
          <p className="mt-0.5 flex items-center gap-1.5 text-[13px] text-muted">
            <span className="size-1.5 rounded-full bg-ok" />
            This device
          </p>
        ) : (
          <p className="mt-0.5 truncate text-[13px] text-muted">
            {lastUsed(device)}
            <span className="max-sm:hidden"> · Signed in {formatDay(device.signed_in_at)}</span>
          </p>
        )}
      </div>
      {!device.current && (
        <button
          type="button"
          aria-label={`Sign out ${deviceName(device)}`}
          onClick={onSignOut}
          className="-mr-2 h-9 shrink-0 cursor-pointer rounded-full px-3 text-[13.5px] font-medium text-muted transition-colors duration-150 hover:bg-surface-2 hover:text-fg"
        >
          Sign out
        </button>
      )}
    </div>
  );
}

type DevicesGroupProps = {
  devices: Device[] | null;
  onSignOut: (device: Device) => void;
  onSignOutOthers: () => void;
};

export function DevicesGroup({ devices, onSignOut, onSignOutOthers }: DevicesGroupProps): React.JSX.Element {
  return (
    <Group title="Where you're signed in">
      <AnimatePresence initial={false}>
        {devices?.map((device) => (
          <motion.div
            key={device.id}
            exit={{ height: 0, opacity: 0 }}
            transition={{ type: "spring", bounce: 0, duration: 0.3 }}
            className="overflow-hidden"
          >
            <DeviceRow device={device} onSignOut={() => onSignOut(device)} />
          </motion.div>
        ))}
      </AnimatePresence>
      <button
        type="button"
        onClick={onSignOutOthers}
        className="flex h-[3.25rem] w-full cursor-pointer items-center gap-3 rounded-b-2xl px-4 text-left text-[14px] font-medium tracking-[-0.01em] text-danger transition-colors duration-150 hover:bg-danger/10"
      >
        <span className="grid w-9 place-items-center">
          <LogOut className="size-[18px]" />
        </span>
        Sign out everywhere else
      </button>
    </Group>
  );
}

function whatStays(app: Device["app"]): string {
  if (app === "desktop") return "Your encryption key and the encrypted copy of your chats stay on that computer.";
  if (app === "cli") return "The conversations it saved stay on that computer.";
  return "It clears your encryption key the next time it opens Karui.";
}

type SignOutDeviceDialogProps = {
  target: Device | "others" | null;
  loading: boolean;
  onConfirm: () => void;
  onClose: () => void;
};

export function SignOutDeviceDialog(
  { target, loading, onConfirm, onClose }: SignOutDeviceDialogProps,
): React.JSX.Element {
  const one = target === "others" ? null : target;
  return (
    <Dialog
      open={target !== null}
      onClose={onClose}
      title={one ? `Sign out ${deviceName(one)}?` : "Sign out everywhere else?"}
      description={one
        ? `Signed in ${formatDay(one.signed_in_at)}. ${whatStays(one.app)}`
        : "Browsers and phones clear your encryption key the next time they open Karui. " +
          "The CLI and the desktop app keep what they saved on that computer."}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" loading={loading} onClick={onConfirm}>
            Sign out
          </Button>
        </>
      }
    />
  );
}
