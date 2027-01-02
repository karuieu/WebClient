import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { FlatCompat } from "@eslint/eslintrc";

/**
 * Use FlatCompat until eslint-config-next publishes native flat config; invoke ESLint directly instead of
 * next lint.
 */
const compat = new FlatCompat({ baseDirectory: dirname(fileURLToPath(import.meta.url)) });

const STORAGE_MESSAGE =
  "Browser storage may hold only settings, layout sizes, the account profile and already-encrypted data, " +
  "never conversation plaintext. If this file stores one of those, add it to browserStorageFiles in eslint.config.mjs.";

const ZERO_DELAY_TIMER =
  "CallExpression:matches([callee.name='setTimeout'], [callee.property.name='setTimeout'])" +
  ":matches([arguments.1.value=0], :not([arguments.1]))";
const ZERO_DELAY_MESSAGE =
  "A zero-delay timer hides an ordering fault: the reader of some state runs before its writer. " +
  "Fix the order, or let the reader subscribe to the change instead of waiting a tick.";

const ALIAS_MESSAGE = "Use the @/ alias for project imports.";
const ALIAS_PATTERN = { regex: "^\\.{1,2}(/|$)", message: ALIAS_MESSAGE };
const RELATIVE_DYNAMIC_IMPORT = {
  selector: "ImportExpression[source.value=/^[.][.]?(\\u002f|$)/]",
  message: ALIAS_MESSAGE,
};

const SIDE_RAILS = {
  selector: "Literal[value=/\\bborder-x\\b/]",
  message: "The page has no side rails: run the line full width and align the content with `shell`.",
};

// The files that may use localStorage or sessionStorage, and what each one keeps.
const browserStorageFiles = [
  // Per-account settings: mode switches and choices, no content.
  "lib/artifacts/artifacts.ts",
  "lib/chat/chatTitle.ts",
  "lib/chat/pageReading.ts",
  "lib/connectors/toolApproval.ts",
  "lib/models/providers.ts",
  "lib/models/reasoning.ts",
  "lib/ui/tabTitle.ts",
  // The memory switches (auto, live writes); the memory text itself is stored encrypted on the server.
  "lib/chat/memory.ts",
  // Display preferences: theme, dismissed announcement, panel visibility and widths, sidebar mode.
  "lib/ui/theme.ts",
  "lib/ui/announcement.ts",
  "lib/ui/displaySetting.ts",
  // The signed-in profile (id, e-mail, names, plan): account data, not conversations.
  "lib/account/session.ts",
  // The connector list, encrypted with the account key before it is written.
  "lib/connectors/userConnectors.ts",
];

// Layers: lib holds logic and must not know the screens; the kit is a copy of design-kit's pure look and may
// reach only the few helpers design-kit has an equivalent of (cx, theme, the site URL) and the motion presets.
const LAYER_MESSAGE =
  "Breaks the layer boundary. lib/ must not import from components/ or app/ (move the shared type or function " +
  "into lib/); components/kit/ may import only kit files, components/motion, lib/ui/cx, lib/ui/theme and app/siteUrl.";

const HEADER_MESSAGE =
  "A file starts with its code. Say why next to the line it concerns, or not at all.";

const EFFECT_MESSAGE =
  "No new effects. Compute the value while rendering, react to a click in its handler, reset state with a key or " +
  "useChanged, and subscribe with useSyncExternalStore. When an effect really has to keep something outside React " +
  "in step, raise its count in eslint-suppressions.json and say why in the commit.";

const TIMER_MESSAGE =
  "No new timers. Wait for the event itself; for a label that says Copied for a moment use useCopied. When only " +
  "time can tell, raise the count in eslint-suppressions.json and say why in the commit.";

function banned(selector, message) {
  return {
    meta: { type: "problem", schema: [] },
    create: (context) => ({ [selector]: (node) => context.report({ node, message }) }),
  };
}

const noReactEffect = banned(
  "CallExpression:matches([callee.name=/^use(Layout|Insertion)?Effect$/], [callee.property.name=/^use(Layout|Insertion)?Effect$/])",
  EFFECT_MESSAGE
);

const TIMERS = "/^(setTimeout|setInterval|requestAnimationFrame|requestIdleCallback)$/";
const noTimer = banned(`CallExpression:matches([callee.name=${TIMERS}], [callee.property.name=${TIMERS}])`, TIMER_MESSAGE);

const fileStartsWithCode = {
  meta: { type: "suggestion", schema: [] },
  create(context) {
    return {
      Program(program) {
        const [first] = context.sourceCode.getAllComments();
        if (!first || first.value.startsWith(" Generated")) return;
        const code = program.body.find((node) => node.directive === undefined);
        if (!code || first.range[0] < code.range[0]) context.report({ loc: first.loc, message: HEADER_MESSAGE });
      },
    };
  },
};

const config = [
  { linterOptions: { noInlineConfig: true } },
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      ".next-build/**",
      "next-env.d.ts",
    ],
  },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    rules: {


      // Require unknown with type guards rather than any, including at SDK boundaries.
      "@typescript-eslint/no-explicit-any": "error",

      // Empty catches are intentional for best-effort operations, such as draft writes to full storage.
      "no-empty": ["error", { allowEmptyCatch: true }],

      // A comment that excuses a shortcut gets copied along with the shortcut. Fix the cause instead.
      "no-warning-comments": [
        "error",
        { terms: ["todo", "fixme", "hack", "xxx", "workaround", "for now", "temporary", "quick fix"], location: "anywhere" },
      ],

      // A zero-delay timer moves code behind whatever it was racing, so the race stays and nobody sees it.
      "no-restricted-syntax": ["error", { selector: ZERO_DELAY_TIMER, message: ZERO_DELAY_MESSAGE }],

      "no-restricted-globals": [
        "error",
        { name: "localStorage", message: STORAGE_MESSAGE },
        { name: "sessionStorage", message: STORAGE_MESSAGE },
      ],
      "no-restricted-properties": [
        "error",
        ...["window", "globalThis", "self"].flatMap((object) =>
          ["localStorage", "sessionStorage"].map((property) => ({ object, property, message: STORAGE_MESSAGE }))
        ),
      ],
    },
  },
  {
    files: ["**/*.{ts,tsx,mts,cts}"],
    rules: {
      "@typescript-eslint/explicit-module-boundary-types": "error",
      "no-restricted-imports": ["error", { patterns: [ALIAS_PATTERN] }],
      "no-restricted-syntax": [
        "error",
        { selector: ZERO_DELAY_TIMER, message: ZERO_DELAY_MESSAGE },
        RELATIVE_DYNAMIC_IMPORT,
        SIDE_RAILS,
      ],
    },
  },
  {
    files: ["**/*.{ts,tsx,mts,cts,js,jsx,mjs}"],
    plugins: {
      karui: {
        rules: {
          "file-starts-with-code": fileStartsWithCode,
          "no-react-effect": noReactEffect,
          "no-timer": noTimer,
        },
      },
    },
    rules: {
      "karui/no-react-effect": "error",
      "karui/no-timer": "error",
    },
  },
  {
    files: ["app/**/*.{ts,tsx}", "components/**/*.{ts,tsx}", "lib/**/*.{ts,tsx}"],
    rules: { "karui/file-starts-with-code": "error" },
  },
  {
    files: ["components/kit/useCopied.ts", "components/auth/useAuthControls.ts"],
    rules: { "karui/no-timer": "off" },
  },
  {
    files: browserStorageFiles,
    rules: { "no-restricted-globals": "off", "no-restricted-properties": "off" },
  },
  {
    files: ["lib/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [ALIAS_PATTERN, { group: ["@/components/**", "@/app/**"], message: LAYER_MESSAGE }] },
      ],
    },
  },
  {
    files: ["components/kit/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            ALIAS_PATTERN,
            // Regexes, because a gitignore pattern cannot re-include a file under an excluded folder.
            { regex: "^@/lib/(?!ui/(cx|theme)$)", message: LAYER_MESSAGE },
            { regex: "^@/app/(?!siteUrl$)", message: LAYER_MESSAGE },
            { regex: "^@/components/(?!kit/|motion(/|$))", message: LAYER_MESSAGE },
          ],
        },
      ],
    },
  },
]

export default config;
