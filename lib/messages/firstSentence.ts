const sentences = new Intl.Segmenter(undefined, { granularity: "sentence" });

export function splitFirstSentence(text: string): { first: string; rest: string } {
  const trimmed = text.trim();
  const [segment] = sentences.segment(trimmed);
  const first = segment?.segment ?? "";
  return { first: first.trim(), rest: trimmed.slice(first.length).trim() };
}
