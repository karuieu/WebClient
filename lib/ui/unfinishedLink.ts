export function withoutUnfinishedLink(text: string): string {
  // While an answer streams, a link shows as raw Markdown until its last character. A longer label is
  // more likely bracketed text, and "\[" opens a formula.
  return text.replace(/(?<!\\)\[(?:[^[\]\n]{0,40}|[^[\]\n]*\](?:\([^)\s]*)?)$/, "");
}
