import { redirect } from "next/navigation";

import { DEFAULT_SETTINGS_TAB, isSettingsTab } from "@/lib/ui/settingsOverlay";

const MOVED_TO_WORKSPACE: Record<string, string> = {
  connectors: "connectors",
  skills: "skills",
  "your-memory": "memory",
};

interface LegacySettingsRedirectProps {
  params: Promise<{ slug?: string[] }>;
}

export default async function LegacySettingsRedirect({
  params,
}: LegacySettingsRedirectProps): Promise<void> {
  const { slug } = await params;
  const requested = slug?.[0];
  const moved = requested ? MOVED_TO_WORKSPACE[requested] : undefined;
  if (moved) redirect(`/workspace?tab=${moved}`);
  const tab = isSettingsTab(requested) ? requested : DEFAULT_SETTINGS_TAB;
  redirect(`/new?settings=${tab}`);
}
