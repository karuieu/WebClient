"use client";

import * as React from "react";
import { cascade, Enter } from "@/components/kit/Enter";
import { FileBraces, FileText, Folder, Globe, Presentation } from "@/components/kit/icons";
import { useNow } from "@/components/kit/useMounted";
import { type ArtifactType, codeLanguageOf, slidesDocument, toDocument } from "@/lib/artifacts/artifacts";
import { cx } from "@/lib/ui/cx";
import { HighlightedCode } from "@/components/app/chat/HighlightedCode";
import { SlideThumbnail } from "@/components/app/chat/Slides";
import { stamp } from "@/components/app/ChatsView";

export const ARTIFACT_TYPES: readonly { id: ArtifactType; label: string }[] = [
  { id: "markdown", label: "Docs" },
  { id: "html", label: "Sites" },
  { id: "code", label: "Code" },
  { id: "slides", label: "Slides" },
];

export type ArtifactItem = {
  id: string;
  title: string;
  type: ArtifactType;
  path?: string;
  source: string;
  version: number;
  projectName?: string | null;
  updatedAt: string;
};

export type OpenArtifact = (a: ArtifactItem) => void;

const PAGE_WIDTH = 560;
const CODE_LINES = 18;

const TYPE_ICON = { markdown: FileText, html: Globe, code: FileBraces, slides: Presentation } as const;

function typeLabel({ type, path }: ArtifactItem): string {
  if (type === "code") return codeLanguageOf(path).label;
  if (type === "slides") return "Slides";
  return type === "markdown" ? "Doc" : "Site";
}

type ScaledPageProps = {
  document?: string;
  height?: number;
  margin?: boolean;
  children?: React.ReactNode;
};

function ScaledPage({ document, height = PAGE_WIDTH * 1.5, margin, children }: ScaledPageProps) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [scale, setScale] = React.useState(0);
  const [loaded, setLoaded] = React.useState(document === undefined);

  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setScale(entry.contentRect.width / PAGE_WIDTH));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      aria-hidden="true"
      className="absolute inset-0 origin-top transition-transform duration-700 ease-out-soft group-hover/row:scale-[1.04] motion-reduce:transition-none motion-reduce:group-hover/row:scale-100"
    >
      {scale > 0 && (
        <div
          className={cx(
            "pointer-events-none origin-top-left transition-opacity duration-300",
            loaded ? "opacity-100" : "opacity-0",
          )}
          style={{ width: PAGE_WIDTH, height, transform: `scale(${scale})` }}
        >
          {document === undefined ? children : (
            <iframe
              title=""
              tabIndex={-1}
              srcDoc={document}
              sandbox=""
              scrolling="no"
              onLoad={() => setLoaded(true)}
              className={cx("size-full border-0", margin ? "px-4 pt-3" : "bg-white")}
            />
          )}
        </div>
      )}
    </div>
  );
}

const frame =
  "relative block aspect-[4/3] overflow-hidden rounded-2xl ring-1 ring-line-strong transition-[box-shadow] duration-300 group-hover/row:shadow-soft";

function SlideThumb({ source }: { source: string }) {
  const document = React.useMemo(() => slidesDocument(source, { only: 0 }), [source]);
  const [loaded, setLoaded] = React.useState(false);
  return (
    <span className={cx(frame, "grid place-items-center bg-surface px-4")}>
      <span
        aria-hidden="true"
        className={cx(
          "block w-full transition-[opacity,transform] duration-300 group-hover/row:scale-[1.04] motion-reduce:group-hover/row:scale-100",
          loaded ? "opacity-100" : "opacity-0",
        )}
      >
        <SlideThumbnail document={document} onLoad={() => setLoaded(true)} />
      </span>
    </span>
  );
}

function Thumb({ artifact }: { artifact: ArtifactItem }) {
  const document = React.useMemo(() => {
    if (artifact.type === "code" || artifact.type === "slides") return "";
    return toDocument({ title: artifact.title, type: artifact.type, content: artifact.source });
  }, [artifact.title, artifact.type, artifact.source]);

  if (artifact.type === "slides") return <SlideThumb source={artifact.source} />;

  if (artifact.type === "code") {
    return (
      <span className={cx(frame, "bg-surface")}>
        <ScaledPage>
          <div className="px-7 py-6 font-mono text-[15px] leading-[1.65]">
            <HighlightedCode language={codeLanguageOf(artifact.path).prism} preStyle={{ overflow: "hidden" }}>
              {artifact.source.split("\n").slice(0, CODE_LINES).join("\n")}
            </HighlightedCode>
          </div>
        </ScaledPage>
        <span
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-surface to-transparent"
        />
      </span>
    );
  }
  if (artifact.type === "markdown") {
    return (
      <span className={cx(frame, "bg-surface")}>
        <ScaledPage document={document} margin />
        <span
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-surface to-transparent"
        />
      </span>
    );
  }
  return (
    <span className={cx(frame, "bg-white [color-scheme:light]")}>
      <ScaledPage document={document} />
    </span>
  );
}

type TileProps = {
  artifact: ArtifactItem;
  onOpen: OpenArtifact;
  now: Date | null;
  enterDelay?: number;
};

function Tile({ artifact, onOpen, now, enterDelay }: TileProps) {
  const TypeIcon = TYPE_ICON[artifact.type];
  const tile = (
    <li className="group/row relative">
      <button
        type="button"
        onClick={() => onOpen(artifact)}
        className="block w-full cursor-pointer rounded-2xl text-left transition-transform duration-150 active:scale-[0.985]"
      >
        <Thumb artifact={artifact} />
        <span className="block px-1 pt-3.5">
          <span className="block truncate text-[15px] tracking-[-0.01em]">{artifact.title}</span>
          <span className="mt-1 flex min-w-0 items-center gap-2 font-mono text-[11.5px] text-muted">
            <span className="flex shrink-0 items-center gap-1">
              <TypeIcon className="size-3" />
              {typeLabel(artifact)}
              {artifact.version > 1 && ` v${artifact.version}`}
            </span>
            <span aria-hidden="true">·</span>
            <span className="shrink-0">{now ? stamp(artifact.updatedAt, now) : "\u00a0"}</span>
            {artifact.projectName && (
              <>
                <span aria-hidden="true">·</span>
                <span className="flex min-w-0 items-center gap-1">
                  <Folder className="size-3" />
                  <span className="truncate">{artifact.projectName}</span>
                </span>
              </>
            )}
          </span>
        </span>
      </button>
    </li>
  );

  if (enterDelay === undefined) return tile;
  return (
    <Enter delay={enterDelay} offset={10} blur={false}>
      {tile}
    </Enter>
  );
}

type ArtifactGalleryProps = {
  artifacts: ArtifactItem[];
  onOpen: OpenArtifact;
  cascadeFrom?: number;
};

export function ArtifactGallery({ artifacts, onOpen, cascadeFrom }: ArtifactGalleryProps): React.JSX.Element {
  const now = useNow();
  return (
    <div className="@container">
      <ul className="grid grid-cols-1 gap-x-5 gap-y-8 @sm:grid-cols-2 @3xl:grid-cols-3">
        {artifacts.map((a, i) => (
          <Tile
            key={a.id}
            artifact={a}
            onOpen={onOpen}
            now={now}
            enterDelay={cascadeFrom === undefined ? undefined : cascade(cascadeFrom + i, 120, 45)}
          />
        ))}
      </ul>
    </div>
  );
}
