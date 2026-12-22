const LOGOS = [
  "gmail", "google-drive", "google-docs", "google-calendar", "slack", "notion", "github", "linear", "atlassian",
  "asana", "zapier", "sentry", "stripe", "hubspot", "todoist", "trello", "airtable", "miro", "clickup", "gitlab",
  "readwise", "vercel", "dropbox", "monday", "box", "nextcloud", "n8n", "vikunja", "outlook-mail",
  "outlook-calendar", "onedrive", "sharepoint", "teams",
] as const;

export type BrandLogoId = (typeof LOGOS)[number];

const SHARED_FILES: Partial<Record<BrandLogoId, string>> = {
  "outlook-mail": "outlook",
  "outlook-calendar": "outlook",
};

// These marks are dark on a light background, so the dark theme gets the brand's light version.
const DARK_VARIANTS: ReadonlySet<BrandLogoId> = new Set(["github", "vercel", "sentry"]);

export function isBrandLogoId(id: string): id is BrandLogoId {
  return LOGOS.some((logo) => logo === id);
}

export function brandLogoFiles(id: BrandLogoId): { light: string; dark?: string } {
  const file = SHARED_FILES[id] ?? id;
  return { light: `${file}.svg`, dark: DARK_VARIANTS.has(id) ? `${file}-dark.svg` : undefined };
}
