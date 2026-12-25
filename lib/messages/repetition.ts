const LOOP_REPEAT_LIMIT = 4;
// Banners, table rules, indentation and rows of zeros repeat too, but never for this long.
const LOOP_MIN_CHARS = 1_000;
const LOOP_MIN_PHRASE = 4;
const MAX_PHRASE_CHARS = 400;
const CHECK_EVERY_CHARS = 200;

export function findLoopCut(text: string): number {
  for (let phrase = LOOP_MIN_PHRASE; phrase <= MAX_PHRASE_CHARS; phrase++) {
    const span = phrase * Math.max(LOOP_REPEAT_LIMIT, Math.ceil(LOOP_MIN_CHARS / phrase));
    if (span > text.length) continue;

    let at = text.length - span + phrase;
    while (at < text.length && text[at] === text[at - phrase]) at++;
    if (at < text.length) continue;

    let loopStart = text.length - span;
    while (loopStart > 0 && text[loopStart - 1] === text[loopStart - 1 + phrase]) loopStart--;
    return loopStart + phrase;
  }
  return -1;
}

// How long the rest of the stream is still read after a repetition cut; an answer that hasn't ended by then is refused.
export const DRAIN_LIMIT_MS = 30_000;

export function createLoopGuard(): (text: string) => number {
  let checkedAt = 0;
  return (text) => {
    if (text.length - checkedAt < CHECK_EVERY_CHARS) return -1;
    checkedAt = text.length;
    return findLoopCut(text);
  };
}
