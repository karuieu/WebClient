import type { Extension as FromMarkdownExtension } from "mdast-util-from-markdown";
import type { Code as Character, Effects, Extension as SyntaxExtension, State, Token, Tokenizer } from "micromark-util-types";
import type {} from "remark-parse";
import type { Processor } from "unified";

declare module "micromark-util-types" {
  interface TokenTypeMap {
    formulaBlock: "formulaBlock";
    formulaText: "formulaText";
    formulaPart: "formulaPart";
  }
}

const DOLLAR = 36;
const BACKSLASH = 92;
const CLOSING: Record<number, number> = { 40: 41, 91: 93 };
const ROUND = 40;
const SQUARE = 91;

const isLineEnding = (code: Character): boolean => code !== null && code < -2;
const isSpace = (code: Character): boolean => code === -2 || code === -1 || code === 32;

// "\[Chorus\]" and "$$ – $$" are words and prices between the same marks, so a displayed formula must show some maths.
const looksLikeMaths = (tex: string): boolean => /[\\^=+<>]/.test(tex);

// Long enough to tell a formula that is still arriving from a price range such as "$$ – moderate".
const UNDECIDED = 12;
const mayBecomeMaths = (tex: string): boolean => tex.trim().length < UNDECIDED || looksLikeMaths(tex);

// micromark cuts the text at every line ending, so a token may hold other tokens across one but no characters.
function writer(effects: Effects): { take: (code: Character) => void; close: () => void } {
  let isOpen = false;
  const close = (): void => {
    if (isOpen) effects.exit("formulaPart");
    isOpen = false;
  };
  const take = (code: Character): void => {
    if (isLineEnding(code)) {
      close();
      effects.enter("lineEnding");
      effects.consume(code);
      effects.exit("lineEnding");
      return;
    }
    if (!isOpen) effects.enter("formulaPart");
    isOpen = true;
    effects.consume(code);
  };
  return { take, close };
}

/** `streamedFrom` is where the paragraph still being written starts; a formula left open there is hidden, not shown as code. */
function syntax(streamedFrom: number): SyntaxExtension {
  const text = (opening: number): Tokenizer =>
    function (effects, ok, nok) {
      const from = this.now();
      const isStreaming = from.offset >= streamedFrom;
      const tex = (): string => this.sliceSerialize({ start: from, end: this.now() }).slice(2);
      const { take, close } = writer(effects);
      const finish = (code: Character): State | undefined => {
        close();
        effects.exit("formulaText");
        return ok(code);
      };

      const open: State = (code) => {
        if (code === null && isStreaming) return finish(code);
        if (code !== opening) return nok(code);
        take(code);
        return inside;
      };
      const inside: State = (code) => {
        if (code === null) return isStreaming ? finish(code) : nok(code);
        take(code);
        return code === BACKSLASH ? escaped : inside;
      };
      const escaped: State = (code) => {
        // A formula never opens another one; reading on would make a text full of open marks slow.
        if (code === opening) return nok(code);
        if (code === null || code !== CLOSING[opening]) return inside(code);
        const written = tex().slice(0, -1);
        if (!written.trim() || (opening === SQUARE && !looksLikeMaths(written))) return nok(code);
        take(code);
        return finish;
      };
      return (code) => {
        effects.enter("formulaText");
        take(code);
        return open;
      };
    };

  const block: Tokenizer = function (effects, ok, nok) {
    const from = this.now();
    const { interrupt } = this;
    const isStreaming = from.offset >= streamedFrom;
    const tex = (): string => this.sliceSerialize({ start: from, end: this.now() }).slice(2);
    let mark: Character = null;
    const { take, close } = writer(effects);
    const finish = (code: Character): State | undefined => {
      close();
      effects.exit("formulaBlock");
      return ok(code);
    };
    const unclosed = (code: Character): State | undefined =>
      isStreaming && mayBecomeMaths(tex()) ? finish(code) : nok(code);

    const open: State = (code) => {
      if (code === null) return unclosed(code);
      if (code !== (mark === DOLLAR ? DOLLAR : SQUARE)) return nok(code);
      take(code);
      return opened;
    };
    const opened: State = (code) => (mark === DOLLAR && code === DOLLAR ? nok(code) : inside(code));
    const inside: State = (code) => {
      if (code === null) return unclosed(code);
      if (isLineEnding(code)) {
        // The rest of the formula can't be read while the paragraph above it is still open, so its first line decides.
        if (interrupt) return !tex().trim() || looksLikeMaths(tex()) ? finish(code) : nok(code);
        take(code);
        return lineStart;
      }
      take(code);
      return code === mark ? closing : code === BACKSLASH ? escaped : inside;
    };
    const lineStart: State = (code) => {
      if (this.parser.lazy[this.now().line]) return nok(code);
      if (!isSpace(code)) return isLineEnding(code) ? nok(code) : inside(code);
      take(code);
      return lineStart;
    };
    const escaped: State = (code) => {
      if (code === null || isLineEnding(code)) return inside(code);
      take(code);
      return inside;
    };
    const closing: State = (code) => {
      if (code === SQUARE && mark === BACKSLASH) return nok(code);
      if (code !== (mark === DOLLAR ? DOLLAR : CLOSING[SQUARE])) return mark === DOLLAR ? inside(code) : escaped(code);
      if (!looksLikeMaths(tex().slice(0, -1))) return nok(code);
      take(code);
      return closed;
    };
    const closed: State = (code) => {
      if (code === null || isLineEnding(code)) return finish(code);
      if (!isSpace(code)) return nok(code);
      take(code);
      return closed;
    };
    return (code) => {
      mark = code;
      effects.enter("formulaBlock");
      take(code);
      return open;
    };
  };

  const display = { name: "formulaBlock", tokenize: block, concrete: true };
  return {
    flow: { [DOLLAR]: display, [BACKSLASH]: display },
    text: {
      [BACKSLASH]: [
        { name: "formulaText", tokenize: text(ROUND) },
        { name: "formulaText", tokenize: text(SQUARE) },
      ],
    },
  };
}

const CLOSED = /^(?:\\\([\s\S]*\\\)|\\\[[\s\S]*\\\]|\$\$[\s\S]+\$\$)$/;

function nodeFor(source: string): { value: string; data: { hProperties: { className: string[] } } } {
  const kind = !CLOSED.test(source) ? UNFINISHED_FORMULA : source.startsWith("\\(") ? INLINE_FORMULA : DISPLAY_FORMULA;
  return { value: source, data: { hProperties: { className: [kind] } } };
}

const nodes: FromMarkdownExtension = {
  enter: {
    formulaBlock(token: Token) {
      this.enter({ type: "code", ...nodeFor(this.sliceSerialize(token).trim()) }, token);
    },
    formulaText(token: Token) {
      this.enter({ type: "inlineCode", ...nodeFor(this.sliceSerialize(token)) }, token);
    },
  },
  exit: {
    formulaBlock(token: Token) {
      this.exit(token);
    },
    formulaText(token: Token) {
      this.exit(token);
    },
  },
};

export const INLINE_FORMULA = "formula-inline";
export const DISPLAY_FORMULA = "formula-display";
export const UNFINISHED_FORMULA = "formula-unfinished";

/** Reads \(…\), \[…\] and $$…$$ on lines of their own. A single $ stays a dollar sign: prices are far more common. */
export function remarkFormulas(this: Processor, streamed?: string): void {
  const data = this.data();
  const streamedFrom = streamed === undefined ? Infinity : ([...streamed.matchAll(/\n[ \t]*\n/g)].at(-1)?.index ?? 0);
  (data.micromarkExtensions ??= []).push(syntax(streamedFrom));
  (data.fromMarkdownExtensions ??= []).push(nodes);
}
