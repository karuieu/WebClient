import Image from "next/image";
import { cx } from "@/lib/ui/cx";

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

export function BrandLogo({ id, className }: { id: BrandLogoId; className?: string }): React.JSX.Element {
  const src = `/connectors/${SHARED_FILES[id] ?? id}`;
  const image = (file: string, theme?: string) => (
    <Image
      src={file}
      alt=""
      width={24}
      height={24}
      unoptimized
      draggable={false}
      className={cx("object-contain", theme, className)}
    />
  );
  if (!DARK_VARIANTS.has(id)) return image(`${src}.svg`);
  return (
    <>
      {image(`${src}.svg`, "dark:hidden")}
      {image(`${src}-dark.svg`, "hidden dark:block")}
    </>
  );
}
