export function splitQuote(text: string): { quote: string | null; text: string } {
  const match = /^((?:>[^\n]*\n?)+)\n+([\s\S]*)$/.exec(text);
  if (!match) return { quote: null, text };

  const quote = match[1]
    .split("\n")
    .map((line) => line.replace(/^> ?/, ""))
    .join("\n")
    .trim();
  return { quote, text: match[2].trim() };
}

export function toBlockquote(text: string): string {
  return text
    .trim()
    .split("\n")
    .map((line) => `> ${line}`.trimEnd())
    .join("\n");
}
