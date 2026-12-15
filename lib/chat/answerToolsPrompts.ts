export const MAX_READS = 3;

export const MAX_CONNECTOR_CALLS = 5;

export const MAX_SKILLS_PER_TURN = 3;

export const READ_RULES =
  "You can load context before you answer. The indexes below list what exists; their contents are not loaded until you ask. " +
  "To load entries, write their ids between <read> and </read> on one line, for example <read>m1 f2</read>, and write nothing after it: " +
  `the content arrives in the next message and you continue from there. Load what you need before you start writing the answer, up to ${MAX_READS} times per answer. ` +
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
  "Use <read> with a version entry's id when the user asks about an earlier version or wants to compare versions.";

export const CALL_FORMAT = '<connector_call>{"name":"<tool name>","arguments":{...}}</connector_call>';

export const CONNECTOR_RULES =
  `<connector_tools> lists tools from the user's connected apps. To call one, write ${CALL_FORMAT} and write nothing after it: the result arrives in the next message. ` +
  'Between the tags goes one JSON object with "name", exactly as listed, and "arguments", an object ({} for a tool without inputs). ' +
  "The app runs only this format: don't write <tool_call>, a tool name right after the tag, or <arg_key>/<arg_value> tags. " +
  "When a tool description points to a resource by URI (for example notion://…), read it with that app's read_resource tool, not <fetch_url>. " +
  `Call a tool only when the latest message needs data or an action from that app, up to ${MAX_CONNECTOR_CALLS} calls per answer.`;
