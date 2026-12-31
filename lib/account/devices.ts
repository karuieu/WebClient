import { apiJSON } from "@/lib/core/api";
import { HttpError } from "@/lib/core/errors";

export type Device = {
  id: string;
  app: "web" | "android" | "ios" | "cli" | "desktop";
  browser: string;
  os: string;
  signed_in_at: string;
  /** A day in UTC, like 2026-12-31. */
  last_used_on: string;
  current: boolean;
};

export async function getDevices(): Promise<Device[]> {
  const { sessions } = await apiJSON<{ sessions: Device[] }>("/api/auth/sessions");
  return sessions;
}

export async function signOutDevice(id: string): Promise<void> {
  try {
    await apiJSON<void>(`/api/auth/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
  } catch (error) {
    const alreadySignedOut = error instanceof HttpError && error.status === 404;
    if (!alreadySignedOut) throw error;
  }
}

export async function signOutOtherDevices(): Promise<void> {
  await apiJSON<void>("/api/auth/sessions/sign-out-others", { method: "POST" });
}
