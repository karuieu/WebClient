"use client";

import * as React from "react";
import type { SyntaxHighlighterProps } from "react-syntax-highlighter";

const quiet = { color: "var(--muted)" };
const keyword = { color: "var(--code-keyword)", fontWeight: "var(--code-weight)" as React.CSSProperties["fontWeight"] };
const string = { color: "var(--code-string)" };
const number = { color: "var(--code-number)" };
const fn = { color: "var(--code-function)" };
const type = { color: "var(--code-type)" };
const comment = { color: "var(--code-comment)", fontStyle: "italic" };

const codeBox: React.CSSProperties = { color: "var(--fg)", background: "none", fontFamily: "inherit" };
const preBox: React.CSSProperties = { color: "var(--fg)", background: "none", margin: 0, padding: 0, overflow: "auto" };

const codeTheme: Record<string, React.CSSProperties> = {
  'pre[class*="language-"]': preBox,
  comment,
  prolog: comment,
  doctype: comment,
  cdata: comment,
  punctuation: quiet,
  operator: quiet,
  string,
  char: string,
  "attr-value": string,
  regex: string,
  "template-string": string,
  url: string,
  keyword,
  important: keyword,
  atrule: keyword,
  tag: keyword,
  builtin: type,
  "class-name": type,
  "attr-name": fn,
  property: fn,
  function: fn,
  number,
  boolean: number,
  constant: number,
  inserted: { color: "var(--ok)" },
  deleted: { color: "var(--danger)" },
  // As a theme key the class stays off the span, which would otherwise get Tailwind's `.table` (display: table).
  table: { display: "inline" },
};

type Highlighter = React.ComponentType<SyntaxHighlighterProps>;

// The grammars are a quarter of the app's JavaScript, so they load with the first code on screen.
let loaded: Highlighter | null = null;
let loading: Promise<Highlighter> | null = null;

function loadHighlighter(): Promise<Highlighter> {
  loading ??= import("react-syntax-highlighter/dist/esm/prism")
    .then((module) => (loaded = module.default))
    .catch((error: unknown) => {
      // The next code on screen tries again.
      loading = null;
      throw error;
    });
  return loading;
}

function useHighlighter(): Highlighter | null {
  const [highlighter, setHighlighter] = React.useState<Highlighter | null>(() => loaded);
  React.useEffect(() => {
    if (highlighter) return;
    let shown = true;
    loadHighlighter().then(
      (ready) => {
        if (shown) React.startTransition(() => setHighlighter(() => ready));
      },
      () => {},
    );
    return () => {
      shown = false;
    };
  }, [highlighter]);
  return highlighter;
}

/** Code in colour. Until the colouring has loaded, or if it can't load, the same text in the same boxes without colour. */
export function HighlightedCode({
  children,
  language,
  preStyle,
  codeStyle,
}: {
  children: string;
  language?: string;
  preStyle?: React.CSSProperties;
  /** Replaces the look of the code element, not only adds to it. */
  codeStyle?: React.CSSProperties;
}): React.JSX.Element {
  const Highlighter = useHighlighter();
  const style: React.CSSProperties = { whiteSpace: "pre", ...(codeStyle ?? codeBox) };
  const code = { className: language && `language-${language}`, style };
  if (!Highlighter) {
    return (
      <div style={{ ...preBox, ...preStyle }}>
        <code {...code}>{children}</code>
      </div>
    );
  }
  return (
    <Highlighter language={language} style={codeTheme} PreTag="div" customStyle={preStyle} codeTagProps={code}>
      {children}
    </Highlighter>
  );
}
