const HIGHLIGHT_NAME = "karui-quoted";

let highlight: Highlight | null = null;

function isSupported(): boolean {
  return typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight !== "undefined";
}

/** Use CSS Custom Highlights instead of mutating React-owned DOM. */
export function markQuoted(range: Range): void {
  if (!isSupported()) return;

  if (!highlight) {
    highlight = new Highlight();
    CSS.highlights.set(HIGHLIGHT_NAME, highlight);
  }
  highlight.add(range.cloneRange());
}

export function clearQuoted(): void {
  highlight?.clear();
}
