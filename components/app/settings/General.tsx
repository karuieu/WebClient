"use client";

import * as React from "react";
import { Button } from "@/components/kit/Button";
import { Switch } from "@/components/kit/Controls";
import { ArrowUpRight } from "@/components/kit/icons";
import { Segmented } from "@/components/kit/Segmented";
import { useTheme } from "@/lib/ui/theme";
import { cx } from "@/lib/ui/cx";
import { Group, Row } from "@/components/app/settings/Layout";
import { useChanged } from "@/components/kit/useChanged";

type GeneralSettingsProps = {
  displayName: string;
  fullName: string;
  nameMax: number;
  savingProfile?: boolean;
  onSaveProfile: (displayName: string, fullName: string) => void;
  onOpenInstructions: () => void;
  titleMode: "ai" | "first-message";
  onTitleMode: (m: "ai" | "first-message") => void;
  artifacts: boolean;
  onArtifacts: (v: boolean) => void;
  openPages: boolean;
  onOpenPages: (v: boolean) => void;
  tabNames: boolean;
  onTabNames: (v: boolean) => void;
  version?: string;
  commit?: { hash: string; url: string };
};

const inputClass =
  "h-10 w-full rounded-xl border border-line-strong bg-bg px-3 text-[14.5px] tracking-[-0.01em] outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-subtle focus:border-fg focus:shadow-[0_0_0_3px_var(--line)]";

export function GeneralSettings(p: GeneralSettingsProps): React.JSX.Element {
  const { preference, setPreference } = useTheme();
  const [name, setName] = React.useState(p.displayName);
  const [full, setFull] = React.useState(p.fullName);
  if (useChanged(p.displayName)) setName(p.displayName);
  if (useChanged(p.fullName)) setFull(p.fullName);

  const profileDirty = name.trim() !== p.displayName || full.trim() !== p.fullName;

  return (
    <>
      <Group title="Profile">
        <Row label="Name" htmlFor="settings-name">
          <input
            id="settings-name"
            data-focus="within"
            value={name}
            maxLength={p.nameMax}
            autoComplete="given-name"
            onChange={(e) => setName(e.target.value)}
            className={inputClass}
          />
        </Row>
        <Row label="Full name" htmlFor="settings-full-name">
          <input
            id="settings-full-name"
            data-focus="within"
            value={full}
            maxLength={p.nameMax}
            autoComplete="name"
            onChange={(e) => setFull(e.target.value)}
            className={inputClass}
          />
          <div
            className={cx(
              "flex justify-end overflow-hidden transition-[max-height,opacity,margin] duration-300",
              profileDirty ? "mt-3 max-h-12 opacity-100" : "max-h-0 opacity-0",
            )}
          >
            <Button
              loading={p.savingProfile}
              disabled={!profileDirty}
              onClick={() => p.onSaveProfile(name.trim(), full.trim())}
              tabIndex={profileDirty ? 0 : -1}
            >
              Save
            </Button>
          </div>
        </Row>
      </Group>

      <Group title="Appearance">
        <Row
          label="Theme"
          control={
            <Segmented
              id="settings-theme"
              label="Theme"
              size="sm"
              options={[
                { value: "system", label: "System" },
                { value: "light", label: "Light" },
                { value: "dark", label: "Dark" },
              ]}
              value={preference}
              onChange={setPreference}
            />
          }
        />
      </Group>

      <Group>
        <Row
          label="Custom instructions"
          description="Read and edit them in Workspace."
          control={
            <Button variant="secondary" onClick={p.onOpenInstructions}>
              Open
            </Button>
          }
        />
      </Group>

      <Group title="Chats">
        <Row
          label="Chat titles"
          control={
            <Segmented
              id="settings-titles"
              label="Chat titles"
              size="sm"
              options={[
                { value: "ai", label: "By AI" },
                { value: "first-message", label: "First message" },
              ]}
              value={p.titleMode}
              onChange={p.onTitleMode}
            />
          }
        />
        <Row
          label="Documents"
          description="Standalone documents you can open, print and download."
          control={<Switch checked={p.artifacts} onChange={p.onArtifacts} label="Documents in answers" />}
        />
        <Row
          label="Open pages without asking"
          description="When off, Karui asks before it opens an address that didn't come from you, a search or a page it read."
          control={<Switch checked={p.openPages} onChange={p.onOpenPages} label="Open pages without asking" />}
        />
        <Row
          label="Names in the tab"
          description="Show the name in the browser tab. Browsers keep tab titles in history, unencrypted, and may sync them."
          control={<Switch checked={p.tabNames} onChange={p.onTabNames} label="Names in the browser tab" />}
        />
      </Group>

      <p className="mt-9 flex items-center gap-1.5 px-1 font-mono text-[11px] text-muted">
        {p.version && <span>{p.version}</span>}
        {p.version && p.commit && <span aria-hidden>·</span>}
        {p.commit && (
          <a
            href={p.commit.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Commit ${p.commit.hash} on GitHub`}
            className="inline-flex items-center gap-1 underline-offset-4 hover:text-fg hover:underline"
          >
            {p.commit.hash}
            <ArrowUpRight className="size-3" />
          </a>
        )}
      </p>
    </>
  );
}
