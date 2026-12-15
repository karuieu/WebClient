export function splitQuote(text: string): { quote: string | null; text: string } {
  const m = /^((?:>[^\n]*\n?)+)\n+([\s\S]*)$/.exec(text);
  if (!m) return { quote: null, text };
  const quote = m[1]
    .split("\n")
    .map((l) => l.replace(/^> ?/, ""))
    .join("\n")
    .trim();
  return { quote, text: m[2].trim() };
}

export function toBlockquote(text: string): string {
  return text
    .trim()
    .split("\n")
    .map((line) => `> ${line}`.trimEnd())
    .join("\n");
}
