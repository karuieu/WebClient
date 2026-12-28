"use client";

import * as React from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cx } from "@/lib/ui/cx";
import { domainOf } from "@/lib/ui/domainOf";
import { remarkRunOnList } from "@/lib/ui/remarkRunOnList";
import { remarkSourceLinks, type Source } from "@/lib/ui/remarkSourceLinks";
import { remarkSubSup } from "@/lib/ui/remarkSubSup";
import { AppLink, appPlace } from "@/components/app/chat/AppLink";
import { CodeBlock } from "@/components/app/chat/CodeBlock";

function ScrollableTable({ children }: { children: React.ReactNode }) {
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const [hasMoreRight, setHasMoreRight] = React.useState(false);

  const updateHint = React.useCallback(() => {
    const el = scrollRef.current;
    if (el) setHasMoreRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  }, []);

  React.useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    updateHint();
    const observer = new ResizeObserver(updateHint);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [updateHint]);

  return (
    <div className="my-5 overflow-hidden rounded-2xl border border-line">
      <div
        ref={scrollRef}
        onScroll={updateHint}
        className={cx(
          "overflow-x-auto",
          hasMoreRight && "[mask-image:linear-gradient(to_right,black_calc(100%-40px),transparent)]",
        )}
      >
        <table className="w-full border-collapse text-left text-[14px] [overflow-wrap:normal]">
          {children}
        </table>
      </div>
    </div>
  );
}

interface MessageLinkProps {
  href?: string;
  children?: React.ReactNode;
}

export const INLINE_LINK =
  "underline decoration-line-strong underline-offset-[3px] transition-colors duration-150 hover:decoration-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg";

export function MessageLink({ href, children }: MessageLinkProps): React.JSX.Element {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={INLINE_LINK}
    >
      {children}
    </a>
  );
}

function SourceChip({ href, title, children }: MessageLinkProps & { title: string }): React.JSX.Element {
  return (
    <a
      href={href}
      title={href ? `${title} (${domainOf(href)})` : title}
      target="_blank"
      rel="noopener noreferrer"
      className="mx-0.5 rounded-full bg-surface-2 box-decoration-clone px-2 py-0.5 text-[12px] text-muted transition-colors duration-150 hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg"
    >
      {children}
    </a>
  );
}

const components: Components = {
  h1: ({ children }) => (
    <h1 className="mb-3 mt-8 text-[1.5rem] font-medium leading-tight tracking-[-0.025em] first:mt-0">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="mb-3 mt-7 text-[1.25rem] font-medium leading-snug tracking-[-0.02em] first:mt-0">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="mb-2 mt-6 text-[1.0625rem] font-medium tracking-[-0.015em] first:mt-0">{children}</h3>
  ),
  h4: ({ children }) => <h4 className="mb-2 mt-5 font-medium first:mt-0">{children}</h4>,
  p: ({ children }) => <p className="my-3.5 first:mt-0 last:mb-0">{children}</p>,
  ul: ({ children }) => <ul className="my-3.5 list-disc space-y-1.5 pl-5 marker:text-subtle">{children}</ul>,
  ol: ({ children }) => (
    <ol className="my-3.5 list-decimal space-y-1.5 pl-5 marker:font-mono marker:text-[0.85em] marker:text-muted">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="pl-1">{children}</li>,
  a: ({ href, children, node }) => {
    const source = node?.properties.dataSource;
    if (typeof source === "string") return <SourceChip href={href} title={source}>{children}</SourceChip>;
    const place = appPlace(href);
    return place ? <AppLink place={place} /> : <MessageLink href={href}>{children}</MessageLink>;
  },
  strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
  blockquote: ({ children }) => (
    <blockquote className="my-4 border-l-2 border-line-strong pl-4 text-muted">{children}</blockquote>
  ),
  hr: () => <hr className="my-7 border-line" />,
  table: ({ children }) => <ScrollableTable>{children}</ScrollableTable>,
  thead: ({ children }) => <thead className="bg-surface">{children}</thead>,
  th: ({ children }) => (
    <th className="whitespace-nowrap border-b border-line px-4 py-2.5 font-mono text-[11px] font-normal uppercase tracking-[0.06em] text-muted">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="border-b border-line px-4 py-2.5 align-top [tr:last-child_&]:border-b-0">{children}</td>
  ),
  pre: ({ children }) => <>{children}</>,
  code: ({ className, children }) => {
    const text = String(children ?? "");
    const language = /language-([\w-]+)/.exec(className ?? "")?.[1];
    if (language || text.includes("\n")) {
      return <CodeBlock language={language} code={text.replace(/\n$/, "")} />;
    }
    return <code className="rounded-md bg-surface-2 px-1.5 py-0.5 font-mono text-[0.86em]">{children}</code>;
  },
};

const NO_SOURCES: Source[] = [];

interface MarkdownProps {
  sources?: Source[];
  children: string;
}

export const Markdown = React.memo(function Markdown({ sources = NO_SOURCES, children }: MarkdownProps) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkRunOnList, remarkSubSup, [remarkSourceLinks, sources]]}
      components={components}
    >
      {children}
    </ReactMarkdown>
  );
});
