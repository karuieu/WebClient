"use client";

import * as React from "react";
import { ChevronRight } from "@/components/kit/icons";
import { Segmented, type SegmentedOption } from "@/components/kit/Segmented";
import { cx } from "@/lib/ui/cx";
import { BrandLogo, isBrandLogoId } from "@/components/app/settings/BrandLogo";
import type { ConnectorInfo, ConnectorRoute } from "@/lib/connectors/connectors";

export type ConnectorStatus = "available" | "connected" | "expired";

export type ConnectorItem = ConnectorInfo & {
  status: ConnectorStatus;
  route: ConnectorRoute;
  account?: string;
  custom?: boolean;
  /** false shows Connect as coming soon. */
  ready?: boolean;
};

/** Rejecting onConnect with this shows its message and, with href, a link to fix it. */
export class ConnectError extends Error {
  constructor(
    message: string,
    readonly href?: string,
  ) {
    super(message);
  }
}

export const spring = { type: "spring", bounce: 0, duration: 0.35 } as const;

const ENCLAVE_ROUTE = "Karui Enclave";

export const ROUTES: readonly SegmentedOption<ConnectorRoute>[] = [
  { value: "browser", label: "Browser" },
  { value: "server", label: ENCLAVE_ROUTE },
];

const ROUTES_BROWSER_ONLY: readonly SegmentedOption<ConnectorRoute>[] = [
  { value: "browser", label: "Browser" },
  { value: "server", label: `${ENCLAVE_ROUTE} · Soon`, disabled: true },
];

export function routeOptions(serverRoute: boolean): readonly SegmentedOption<ConnectorRoute>[] {
  return serverRoute ? ROUTES : ROUTES_BROWSER_ONLY;
}

export function host(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function routeLabel(route: ConnectorRoute): "Browser" | "Karui Enclave" {
  return route === "browser" ? "Browser" : ENCLAVE_ROUTE;
}

// Says no more than the app does: it verifies the enclave's build before sealing a request to it, and our servers
// forward the sealed request without the key.
const ENCLAVE_NOTE = "Your browser checks which code the enclave runs before it sends anything, and our servers only pass the encrypted traffic along.";

export function routeNote(c: ConnectorItem): string {
  if (!c.browser) return `This connection goes through Karui's enclave. ${ENCLAVE_NOTE}`;
  if (c.route === "server") return `What ${c.name} sends passes through Karui's enclave on its way to you. ${ENCLAVE_NOTE}`;
  if (c.app || c.oauthInEnclave) return "Sign-in and token renewal go through Karui's enclave. Tool requests go straight from your browser.";
  return `Straight from your browser. What ${c.name} sends never passes through Karui's servers.`;
}

const tileSizes = {
  md: { tile: "size-9 rounded-[11px] text-[14px]", logo: "size-[18px]" },
  lg: { tile: "size-14 rounded-[16px] text-[21px]", logo: "size-7" },
};

export function Tile({ logo, name, size = "md", className }: { logo?: string; name: string; size?: keyof typeof tileSizes; className?: string }): React.JSX.Element {
  return (
    <span
      aria-hidden="true"
      className={cx(
        "grid shrink-0 place-items-center bg-surface font-medium tracking-[-0.01em] ring-1 ring-inset ring-line",
        tileSizes[size].tile,
        className,
      )}
    >
      {logo && isBrandLogoId(logo) ? <BrandLogo id={logo} className={tileSizes[size].logo} /> : name.charAt(0).toUpperCase()}
    </span>
  );
}

export function ConnectionControls({
  connector: c,
  onRoute,
  onDisconnect,
  label = "Connection",
  serverRoute = true,
}: {
  connector: ConnectorItem;
  onRoute: (id: string, route: ConnectorRoute) => void;
  onDisconnect: (id: string) => void;
  label?: string | null;
  serverRoute?: boolean;
}): React.JSX.Element {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        {label && <p className="text-[14px] font-medium tracking-[-0.01em]">{label}</p>}
        {c.browser ? (
          <Segmented
            id={`connector-route-${c.id}`}
            label={`Connection for ${c.name}`}
            size="sm"
            options={routeOptions(serverRoute)}
            value={c.route}
            onChange={(r) => onRoute(c.id, r)}
          />
        ) : (
          <span className="font-mono text-[11px] text-muted">{routeLabel("server")}</span>
        )}
      </div>
      <p className="mt-1.5 max-w-[30rem] text-pretty text-[13px] leading-relaxed text-muted">{routeNote(c)}</p>
      <div className="mt-3 flex items-center justify-between gap-3">
        <span className="truncate font-mono text-[11px] text-subtle">{host(c.url)}</span>
        <button
          type="button"
          onClick={() => onDisconnect(c.id)}
          className="-mr-2 h-9 shrink-0 cursor-pointer rounded-full px-4 text-[13.5px] font-medium text-danger transition-colors duration-150 hover:bg-danger/10"
        >
          Disconnect
        </button>
      </div>
    </>
  );
}

// Same row as the chat list; the connection settings live in the detail it opens.
export function ConnectorRow({
  connector: c,
  meta,
  status,
  onOpen,
  className,
}: {
  connector: ConnectorItem;
  meta: React.ReactNode;
  /** Shown beside the name. */
  status?: React.ReactNode;
  onOpen: (id: string) => void;
  className?: string;
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={() => onOpen(c.id)}
      className={cx("flex min-h-[4.25rem] w-full cursor-pointer items-center gap-3 px-4 py-3 text-left transition-colors duration-150 hover:bg-surface", className)}
    >
      <Tile logo={c.id} name={c.name} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate text-[15px] tracking-[-0.01em]">{c.name}</span>
          {status}
        </span>
        <span className="mt-1 block truncate font-mono text-[11.5px] text-muted">{meta}</span>
      </span>
      <ChevronRight className="size-3.5 shrink-0 text-muted" />
    </button>
  );
}
