"use client";

import type * as React from "react";
import { Markdown } from "@/components/app/chat/Markdown";
import { Processing } from "@/components/app/chat/Processing";
import type { PreparationSegment } from "@/lib/messages/messageBlocks";
import type { Source } from "@/lib/ui/remarkSourceLinks";

interface PreparationProps {
  segments: PreparationSegment[];
  sources: Source[];
  status?: string | null;
}

export function Preparation({ segments, sources, status }: PreparationProps): React.ReactNode {
  const last = segments.length - 1;
  return (
    <div className="[&_button]:min-h-11 [&_a]:min-h-11">
      {segments.map((segment, index) =>
        segment.kind === "message" ? (
          <div
            key={index}
            data-answer
            className="mb-4 text-[0.9375rem] leading-[1.75] [overflow-wrap:anywhere]"
          >
            <Markdown sources={sources}>{segment.text}</Markdown>
          </div>
        ) : (
          <Processing key={index} steps={segment.steps} status={index === last ? status : null} />
        )
      )}
      {segments[last]?.kind !== "processing" && status ? <Processing steps={[]} status={status} /> : null}
    </div>
  );
}
