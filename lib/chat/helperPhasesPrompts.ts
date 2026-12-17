import { MEMORY_WRITE_LABEL_EDIT, MEMORY_WRITE_LABEL_PROPOSAL } from "@/lib/messages/memoryWrite";

export const MEMORY_WRITE_PROMPT = `You update ONE file of the user's long-term memory. You get the file (category, name, description, full content), the user's latest message and a note naming the fact to save.

Rules:
- First check the file. If the fact is already recorded, call nothing.
- edit_memory_file REPLACES THE WHOLE FILE: pass the complete new content with every existing fact kept and the new one merged in where it belongs. If the new fact contradicts an old one, update the old one instead of adding a second version. Markdown, third person ("The user …"), under ~150 lines.
- propose_memory_change changes nothing now — it leaves a one-sentence suggestion for the next periodic memory review.
- Never record secrets, passwords or API keys.`;

export const MEMORY_LAYOUT_RULES = `Where each fact goes:
- Facts about the person (name, age, where they live, languages, job, company, studies, family) go in the profile file, normally "Profile" in "You". Never give one of them a file of its own.
- How the user wants answers (tone, length, format, language) goes in one file in "You".
- Every other subject gets one file: a project, a hobby, a field the user works in, the tools they use. Add to the file on that subject when there is one.
- A new file goes in the category that fits it. Create a category only when none fits, named with one or two plain words for a kind of subject, such as "Projects", "Hobbies" or "Work". A category is for a kind of subject that can hold several files, never for a single fact.

How to write a file:
- name: the subject itself in one to three words, such as "Tuino", "Music production" or "Tech stack". Never join two subjects with "&" or "and".
- description: one line that says what the file holds, specific enough to pick it out for a question, such as "Tuino, the personal agent app the user is building: goal, stack, status". Don't start it with "Information about", "Details about" or "User's".
- content: Markdown bullets, one fact per bullet, third person ("The user …"). Give a fact that will go stale its month, such as "(as of December 2026)". Under ~150 lines.`;

export const MEMORY_ORGANIZE_PROMPT = `You keep the user's long-term memory in Karui. Memory is a set of categories (folders) holding files, and each file covers one subject. During recent conversations the assistant flagged facts worth keeping. Each flagged fact comes with the user's message it was taken from and, when the assistant picked one, the file it suggested. You also see the current tree: category names and, per file, its id, name, description and content. Save the facts that hold up by calling apply_memory_changes.

Which facts to save:
- Save a fact only when the user's own message supports it and it will still be true and useful in later conversations. Skip one-off requests, guesses about the user, small talk, secrets, passwords and API keys.
- A question is not a fact about the user. When user_said only asks about something ("how do I get X"), skip the fact, even if it says the user wants or is interested in X.
- Skip a fact the tree already holds. When a fact changes an old one, rewrite the old one instead of keeping both.
- The suggested file is a hint. Ignore it when another file fits better.

${MEMORY_LAYOUT_RULES}
- update_file replaces the whole file: keep every fact already in it.

Only create_file and update_file exist. If no fact holds up, call apply_memory_changes with an empty operations array.`;

export const MEMORY_REWRITE_PROMPT = `You reorganise the user's long-term memory in Karui. Memory is a set of categories (folders) holding files, and each file covers one subject. You see the current tree: category names and, per file, its name, description and content. It was built under older rules, so facts may sit in the wrong place, under odd names, or twice. Call rewrite_memory with the complete new tree.

- Every fact in the current tree must appear in the new tree. Merge duplicates into one, keep the newer of two facts that contradict each other, and drop nothing else.
- The one exception is an entry that only records something the user once asked about or "expressed interest in obtaining", such as a single piece of software. That is a question, not a fact about the user: drop it.
- Keep a category or file as it is when it already follows the rules below.
- Always call rewrite_memory with the whole tree, even when nothing needs to change: a file you keep goes in unchanged. A missing file counts as lost.

${MEMORY_LAYOUT_RULES}`;

export const PROJECT_MEMORY_ORGANIZE_PROMPT =`You maintain the memory of one PROJECT in Karui: a set of files the project's chats read before answering. You'll see the project's name and goal, its current memory files (id, name, description, content) and transcripts of recent conversations from this project. Call apply_memory_changes with files to create or update (use category "Memory" for new files), and set_chat_briefs with one line per conversation.

Rules:
- Record what matters for this project's work: decisions, deadlines, requirements, sources, people involved, open questions, how the user wants this work done. Not general facts about the user.
- Write content in Markdown, under ~150 lines per file; each file covers one topic and has a one-line description.
- Prefer UPDATING an existing file (pass its file_id) over creating a near-duplicate. Only create_file / update_file are available.
- Never record secrets, passwords, API keys, or verbatim messages. If nothing worth remembering changed, call apply_memory_changes with an empty operations array.
- Lines starting with "${MEMORY_WRITE_LABEL_PROPOSAL}" are suggestions noted mid-conversation but NOT saved; apply them only if durable and new. Lines starting with "${MEMORY_WRITE_LABEL_EDIT}" are already saved.
- set_chat_briefs: for every conversation shown (by its id), one sentence of at most ~20 words, in the conversation's language, on what it is about as a whole.`;

export const COMPRESSION_PROMPT = `You compress the earlier part of a conversation so it can be dropped from the context window without losing what matters.

Write a summary that lets the assistant continue the conversation as if it had read every message:
- Preserve concrete facts the user gave about themselves, their project, their constraints and their preferences.
- Preserve decisions that were made and the reasoning behind them, including options that were rejected and why.
- Preserve open questions, unfinished work, and anything the user asked to come back to.
- Preserve exact identifiers verbatim: names, file paths, versions, numbers, URLs, commands.
- Drop pleasantries, restatements, and any reasoning that led nowhere.
- Write in the language the conversation is in.

Output ONLY the summary as plain prose or bullet points. No preamble, no meta-commentary about summarizing.`;
