export function fenced(text: string, language = ""): string {
  // Longer than any fence inside the text, which would otherwise close this one.
  const longest = Math.max(2, ...Array.from(text.matchAll(/`+/g), ([run]) => run.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${language}\n${text}\n${fence}`;
}
