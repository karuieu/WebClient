export function withoutUnfinishedLink(text: string): string {
  // While an answer streams in, a link would show as raw Markdown until its last character arrives. A label longer
  // than this is more likely text in brackets, and "\[" opens a formula.
  return text.replace(/(?<!\\)\[(?:[^[\]\n]{0,40}|[^[\]\n]*\](?:\([^)\s]*)?)$/, "");
}
