import type { PhalaFunctionTool } from "@/lib/enclave/phalaClient";

export const MAX_READS = 3;

export const MAX_CONNECTOR_CALLS = 5;

export const MAX_SKILLS_PER_TURN = 3;

export const MAX_CODE_RUNS = 6;

export const QUERY_MAX_CHARS = 200;

export type AnswerToolName = "web_search" | "read_page" | "load_context" | "use_connector" | "run_code";

function answerTool(
  name: AnswerToolName,
  description: string,
  properties: Record<string, unknown>,
): PhalaFunctionTool {
  const parameters = { type: "object", properties, required: Object.keys(properties) };
  return { type: "function", function: { name, description, parameters } };
}

// Our server can read these definitions, so every request of an app carries the same ones: a list that followed the
// turn would show who has memory files, connectors or a table to count. DeepSeek also drops all earlier reasoning from a request
// without tools.
export const ANSWER_TOOLS: PhalaFunctionTool[] = [
  answerTool(
    "web_search",
    "Search the web. The results come back with titles, addresses and descriptions. Works only while <web_search_status> offers searches.",
    { query: { type: "string", description: `A short search phrase, up to ${QUERY_MAX_CHARS} characters.` } },
  ),
  answerTool(
    "read_page",
    "Read the text of a web page. Works only while <web_search_status> offers pages.",
    { url: { type: "string", description: "The page's full address, starting with http:// or https://." } },
  ),
  answerTool(
    "load_context",
    "Load entries listed in the indexes in <answer_tools>. Works only when there is an index.",
    { ids: { type: "array", items: { type: "string" }, description: 'Ids from the indexes, for example ["m1","f2"].' } },
  ),
  answerTool(
    "use_connector",
    "Call a tool of an app the user connected. Works only for the tools in <connector_tools>.",
    {
      tool: { type: "string", description: "The tool's name, exactly as listed in <connector_tools>." },
      arguments: { type: "object", description: "The tool's arguments; {} for a tool without inputs." },
    },
  ),
];

export const RUN_CODE_TOOL: PhalaFunctionTool = answerTool(
  "run_code",
  "Run Python on the user's attached files, in a sandbox in their browser. Works only while <run_code_status> offers runs.",
  { code: { type: "string", description: "The whole Python script to run." } },
);

export const CODE_RULES =
  "You can run Python on the user's files: call run_code with a script. Use it for every number, total, comparison or chart that comes from a file, " +
  "also when the file's text is in the conversation, and answer from what the code printed. " +
  "pandas, numpy, matplotlib and openpyxl are installed; nothing else can be, and there is no internet. " +
  "The files are in the working directory. Variables stay for the next run in this answer. Print what you need to see; long output is cut. " +
  "Every matplotlib figure becomes a chart and every other file you save becomes a download. Both stand below your text, so never say they are above, and don't write image tags, links or paths to them. " +
  'Excel number formats in openpyxl always use the English notation, such as "#,##0.00", in every language. ' +
  "Label charts in the language of the conversation. When the code fails, fix it and run it again. When it can't run, say so and don't guess the numbers.";

export const READ_RULES =
  "You can load context before you answer. The indexes below list what exists; their contents are not loaded until you ask. " +
  "To load entries, call load_context with their ids: the content is added to this prompt and you continue from there. " +
  `Load what you need before you start writing the answer, up to ${MAX_READS} times per answer. ` +
  "Load only what the latest message needs; most messages need nothing.";

export const MEMORY_RULES =
  "<memory_index> lists long-term memory files (id, category, name, one-line description). Load a file only when it clearly matters: " +
  "the user refers to something you'd only know from memory, or asks something personal or preference-based. " +
  "Don't pick a file by its category or name alone if the description doesn't match.";

export const LIBRARY_RULES =
  "<library_index> lists files the user added to this project's Library (id, path, size, first line). Load the files the message names or quotes, " +
  "or, for a broad question about the project's material, the few most relevant ones.";

export const SKILL_RULES =
  `<skill_index> lists skills (id, name, when to use it): the user's own instructions for a kind of task, and Karui's (from="Karui"), which hold formats the app expects. Load the skills whose "when to use it" ` +
  `matches what the latest message asks for, at most ${MAX_SKILLS_PER_TURN}. Load none when no skill clearly fits: a skill loaded by mistake changes how the whole answer is written.`;

export const CHAT_FILE_RULES =
  "<chat_files_index> lists the notes, documents and code files written earlier in this chat (id, path, size, title). The latest version of each is usually in the conversation above; " +
  "load one only when you need it and its latest version isn't there.";

export const ARTIFACT_VERSION_RULES =
  "<artifact_version_index> lists older versions of artifacts the user referenced. The current versions are already in <referenced_artifacts>. " +
  "Load a version entry when the user asks about an earlier version or wants to compare versions.";

export const CONNECTOR_RULES =
  "<connector_tools> lists tools from the user's connected apps. To call one, call use_connector with the tool's name exactly as listed and its arguments as an object. " +
  "When a tool description points to a resource by URI (for example notion://…), read it with that app's read_resource tool, not read_page. " +
  `Call a tool only when the latest message needs data or an action from that app, up to ${MAX_CONNECTOR_CALLS} calls per answer.`;
