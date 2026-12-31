"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { SITE_URL } from "@/app/siteUrl";
import { SETTINGS_TABS, type SettingsTab } from "@/components/app/settings/SettingsDialog";
import { WORKSPACE_TABS } from "@/components/app/WorkspaceView";
import { openSettings } from "@/lib/ui/settingsOverlay";

/** False on a shared chat: its reader is outside the app, so a link to one of its pages opens like any other. */
export const InsideAppContext = React.createContext(true);

export interface AppPlace {
  href: string;
  page: "Settings" | "Workspace";
  label: string;
  settingsTab?: SettingsTab;
}

export function appPlace(href: string | undefined): AppPlace | null {
  if (!href || !URL.canParse(href)) return null;
  const url = new URL(href);
  if (url.origin !== new URL(SITE_URL).origin) return null;

  const settings = SETTINGS_TABS.find((tab) => url.pathname === `/settings/${tab.id}`);
  if (settings) {
    return { href, page: "Settings", label: settings.label, settingsTab: settings.id };
  }
  const workspace = WORKSPACE_TABS.find(
    (tab) => url.pathname === "/workspace" && url.searchParams.get("tab") === tab.id,
  );
  return workspace ? { href, page: "Workspace", label: workspace.label } : null;
}

// The name comes from the app, not from the answer, so a link can't claim to lead somewhere else.
export function AppLink({ place }: { place: AppPlace }): React.JSX.Element {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const insideApp = React.useContext(InsideAppContext);

  const open = (event: React.MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (place.settingsTab) openSettings(pathname, place.settingsTab, params);
    else router.push(place.href.slice(new URL(place.href).origin.length));
  };

  return (
    <a
      href={place.href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={insideApp ? open : undefined}
      className="rounded-[3px] text-link underline decoration-link/40 underline-offset-[3px] transition-[text-decoration-color] duration-150 hover:decoration-link focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg"
    >
      {`${place.page} → ${place.label}`}
    </a>
  );
}
