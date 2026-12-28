"use client";

import * as React from "react";
import { Switch } from "@/components/kit/Controls";
import { ArrowUpRight } from "@/components/kit/icons";
import { InfoHint } from "@/components/kit/InfoHint";
import { cx } from "@/lib/ui/cx";
import { host } from "@/components/app/settings/ConnectorParts";
import { Group, Row } from "@/components/app/settings/Layout";

type HelperProvider = {
  name: string;
  model: string;
  links: string[];
};

type ProvidersSettingsProps = {
  helper: HelperProvider;
  autoSearch: boolean;
  onAutoSearch: (v: boolean) => void;
};

export function ProvidersSettings({
  helper,
  autoSearch,
  onAutoSearch,
}: ProvidersSettingsProps): React.JSX.Element {
  return (
    <>
      <section>
        <div className="relative mb-3 flex items-center gap-1 px-1">
          <h3 className="text-label text-fg/80">Helper model</h3>
          <InfoHint label="About the helper model" className="-my-3">
            Only memory updates, conversation summaries and the names of new chats use this provider. Your chat
            model keeps its own provider.
          </InfoHint>
        </div>
        <div className="rounded-2xl border border-line bg-elevated p-5 pb-3">
          <p className="text-[16px] font-medium tracking-[-0.015em]">{helper.name}</p>
          <p className="mt-1 font-mono text-[11px] text-muted">
            {helper.model} · hardware verified in your browser
          </p>
          <div className="mt-3 flex gap-3">
            {helper.links.map((link) => (
              <a
                key={link}
                href={link}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center gap-1 font-mono text-[11px] text-muted underline-offset-4 hover:text-fg hover:underline"
              >
                {host(link)}
                <ArrowUpRight className="size-3" />
              </a>
            ))}
          </div>
        </div>
      </section>

      <Group title="Search">
        <Row
          label="Search the web automatically"
          description="New chats start with Search on. Only the query is sent, never your conversation."
          control={
            <span
              className={cx(
                "[&>button]:before:absolute [&>button]:before:-inset-y-[9px] [&>button]:before:inset-x-0 [&>button]:before:content-['']",
                "[&>button[aria-checked=false]]:ring-muted [&>button[aria-checked=false]>span]:bg-muted",
              )}
            >
              <Switch checked={autoSearch} onChange={onAutoSearch} label="Search the web automatically" />
            </span>
          }
        />
      </Group>
    </>
  );
}
