import * as React from "react";
import { API_URL, apiFetch } from "@/lib/core/api";

const DISMISSED_KEY = "karui_announcement_dismissed";

type AppAnnouncement = {
  title: string;
  message: string;
  link?: { label: string; url: string };
  updatedAt: string;
};

export function parseAnnouncement(body: unknown): AppAnnouncement | null {
  if (!body || typeof body !== "object") return null;
  const value: unknown = (body as Record<string, unknown>).announcement;
  if (!value || typeof value !== "object") return null;

  const fields = value as Record<string, unknown>;
  const { title, message, updated_at: updatedAt } = fields;
  if (
    typeof title !== "string" ||
    typeof message !== "string" ||
    typeof updatedAt !== "string"
  ) {
    return null;
  }
  return { title, message, link: parseLink(fields.link), updatedAt };
}

// The link becomes an href, so anything but a plain https address is dropped rather than trusted.
function parseLink(value: unknown): AppAnnouncement["link"] {
  if (!value || typeof value !== "object") return undefined;
  const { label, url } = value as Record<string, unknown>;
  if (
    typeof label !== "string" ||
    typeof url !== "string" ||
    !label ||
    !url.startsWith("https://")
  ) {
    return undefined;
  }
  return { label, url };
}

async function getAnnouncement(): Promise<AppAnnouncement | null> {
  const response = await apiFetch(`${API_URL}/api/app/announcement`);
  if (!response.ok) return null;
  return parseAnnouncement(await response.json().catch(() => null));
}

function readDismissed(): string | null {
  try {
    return window.localStorage.getItem(DISMISSED_KEY);
  } catch {
    return null;
  }
}

interface AnnouncementState {
  announcement: AppAnnouncement | null;
  open: boolean;
  dismiss: () => void;
}

export function useAnnouncement(): AnnouncementState {
  const [announcement, setAnnouncement] = React.useState<AppAnnouncement | null>(null);
  const [dismissed, setDismissed] = React.useState<string | null>(null);

  React.useEffect(() => {
    let active = true;
    const load = (): void => {
      if (document.visibilityState !== "visible") return;
      getAnnouncement().then(
        (next) => {
          if (!active) return;
          setDismissed(readDismissed());
          setAnnouncement(next);
        },
        () => {},
      );
    };
    load();
    document.addEventListener("visibilitychange", load);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", load);
    };
  }, []);

  const dismiss = (): void => {
    if (!announcement) return;
    setDismissed(announcement.updatedAt);
    try {
      window.localStorage.setItem(DISMISSED_KEY, announcement.updatedAt);
    } catch {
    }
  };

  const open = announcement !== null && dismissed !== announcement.updatedAt;
  return { announcement, open, dismiss };
}
