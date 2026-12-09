type Language = {
  label: string;
  /** Names after a Markdown fence, as in ```py. */
  aliases: readonly string[];
  /** Library and artifact files saved as code. Markdown and HTML are artifact types of their own. */
  extensions: readonly string[];
  prism: string;
  /** Detects code pasted without a fence name. */
  pattern?: RegExp;
};

export type CodeLanguage = { readonly ext: string; readonly prism: string; readonly label: string };

/** Code files with an unknown extension are plain text saved as .txt. */
export const PLAIN_TEXT: CodeLanguage = { ext: "txt", prism: "text", label: "Plain text" };

// Detection takes the first matching pattern, so the order of this list matters:
// TypeScript must come before JavaScript, C++ before C, HTML before the languages it can embed.
const LANGUAGES: readonly Language[] = [
  {
    label: "Python", aliases: ["py", "python"], extensions: ["py"], prism: "python",
    pattern: /^\s*(?:(?:async\s+)?def\s+\w+\([^)]*\).*:|from\s+[\w.]+\s+import\s+\w|print\()/m,
  },
  { label: "Go", aliases: ["go"], extensions: ["go"], prism: "go", pattern: /^\s*(?:package\s+main\b|func\s+\w+\s*\()/m },
  {
    label: "Rust", aliases: ["rs", "rust"], extensions: ["rs"], prism: "rust",
    pattern: /^\s*(?:(?:pub\s+)?fn\s+\w+\s*\(|use\s+\w+::)/m,
  },
  {
    label: "C++", aliases: ["cpp", "c++"], extensions: ["cpp"], prism: "cpp",
    pattern: /^\s*#include\s*<(?:iostream|vector|string|memory)>/m,
  },
  { label: "C", aliases: ["c"], extensions: ["c", "h"], prism: "c", pattern: /^\s*#include\s*<\w+\.h>/m },
  { label: "Java", aliases: ["java"], extensions: ["java"], prism: "java", pattern: /^\s*public\s+(?:final\s+)?class\s+\w+/m },
  {
    label: "HTML", aliases: ["html"], extensions: [], prism: "markup",
    pattern: /<!doctype\s+html\b|<\/?(?:html|head|body|div|span|article|button|script|section)(?:\s|>)/i,
  },
  {
    label: "SQL", aliases: ["sql"], extensions: ["sql"], prism: "sql",
    pattern: /^\s*(?:select\b[\s\S]*?\bfrom\b|insert\s+into\b|create\s+table\b)/i,
  },
  {
    label: "Shell", aliases: ["sh", "bash", "shell"], extensions: ["sh"], prism: "bash",
    pattern: /^(?:#![^\n]*(?:\/|\s)(?:bash|sh|zsh)\b|\s*(?:echo\s+["'$]|export\s+\w+=))/m,
  },
  {
    label: "TypeScript", aliases: ["ts", "typescript"], extensions: ["ts"], prism: "typescript",
    pattern: /^\s*(?:(?:export\s+)?(?:interface\s+\w+\s*[{<]|type\s+\w+\s*=)|(?:const|let|var)\s+\w+\s*:\s*\w)/m,
  },
  {
    label: "JavaScript", aliases: ["js", "javascript"], extensions: ["js", "mjs"], prism: "javascript",
    pattern: /^\s*(?:(?:const|let|var)\s+[\w$]+\s*=|(?:async\s+)?function\s+\w+\s*\(|console\.\w+\s*\()/m,
  },
  {
    label: "CSS", aliases: ["css"], extensions: ["css"], prism: "css",
    pattern: /(?:^|\n)\s*(?:\.[\w-]+|#[\w-]+|:root|body)\s*\{\s*[\w-]+\s*:/,
  },
  { label: "TSX", aliases: ["tsx"], extensions: ["tsx"], prism: "tsx" },
  { label: "JSX", aliases: ["jsx"], extensions: ["jsx"], prism: "jsx" },
  { label: "C#", aliases: ["cs", "c#", "csharp"], extensions: ["cs"], prism: "csharp" },
  { label: "JSON", aliases: ["json"], extensions: ["json"], prism: "json" },
  { label: "YAML", aliases: ["yaml", "yml"], extensions: ["yaml", "yml"], prism: "yaml" },
  { label: "Markdown", aliases: ["md"], extensions: [], prism: "markdown" },
  { label: "TOML", aliases: [], extensions: ["toml"], prism: "toml" },
  { label: "Kotlin", aliases: [], extensions: ["kt"], prism: "kotlin" },
  { label: "Swift", aliases: [], extensions: ["swift"], prism: "swift" },
  { label: "Ruby", aliases: [], extensions: ["rb"], prism: "ruby" },
  { label: "PHP", aliases: [], extensions: ["php"], prism: "php" },
  { label: PLAIN_TEXT.label, aliases: [], extensions: [PLAIN_TEXT.ext], prism: PLAIN_TEXT.prism },
];

const BY_ALIAS = new Map(LANGUAGES.flatMap((language) => language.aliases.map((alias) => [alias, language])));
const BY_EXTENSION = new Map(LANGUAGES.flatMap((language) => language.extensions.map((ext) => [ext, language])));

export function knownCodeLanguage(alias: string): string | undefined {
  return BY_ALIAS.get(alias.toLowerCase())?.label;
}

/** How a file with this lowercase extension is shown as code; undefined when it is not saved as code. */
export function codeFileLanguage(ext: string): CodeLanguage | undefined {
  const language = BY_EXTENSION.get(ext);
  return language && { ext, prism: language.prism, label: language.label };
}

export function detectCodeLanguage(code: string): string | undefined {
  const source = code.trim();
  if (source.startsWith("{") || source.startsWith("[")) {
    try {
      JSON.parse(source);
      return "JSON";
    } catch {
      // Incomplete JSON and code literals can both begin with a brace.
    }
  }
  return LANGUAGES.find(({ pattern }) => pattern?.test(source))?.label;
}
