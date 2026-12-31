import { codeLanguageOf, parseArtifacts } from "@/lib/artifacts/artifacts";
import type { Chat, Message } from "@/lib/chat/chat";
import { parseSkillDrafts } from "@/lib/chat/skills";
import { visibleMessages } from "@/lib/messages/conversation";
import { fenced } from "@/lib/messages/fence";
import { parseMessageBlocks, sourcesOf } from "@/lib/messages/messageBlocks";
import { parseQuestions } from "@/lib/messages/questions";
import { parseMessageContent } from "@/lib/messages/vision";
import { modelLabel } from "@/lib/models/modelName";

/** Where a photo of a message is in the export, or null when it couldn't be read. */
export type PhotoPaths = (message: Message) => { name: string; path: string | null }[];

function inline(text: string): string {
  return text.replace(/\s+/g, " ").trim().replace(/[[\]]/g, "\\$&");
}

function userText(message: Message, photos: ReturnType<PhotoPaths>): string {
  const { text, files } = parseMessageContent(message.content);
  return [
    text,
    ...photos.map(({ name, path }) =>
      path ? `![${inline(name)}](../${path})` : `*Photo that couldn't be exported: ${inline(name)}*`
    ),
    ...files.map((file) => `**${inline(file.name)}**\n\n${fenced(file.content)}`),
  ].filter(Boolean).join("\n\n");
}

function assistantText(content: string): string {
  const { artifacts, text } = parseArtifacts(content);
  const { steps, answer } = parseMessageBlocks(text);
  const { drafts, text: withoutDrafts } = parseSkillDrafts(answer);
  const { questions, text: prose } = parseQuestions(withoutDrafts);
  const sources = new Map(sourcesOf(steps).map(({ title, url }) => [url, title]));
  return [
    prose,
    ...questions.map(({ question, options }) => [question, ...options.map((option) => `- ${option}`)].join("\n")),
    ...artifacts.map((artifact) => {
      const language = artifact.type === "code" ? codeLanguageOf(artifact.path).prism : artifact.type;
      return `**${inline(artifact.title)}**\n\n${fenced(artifact.content, language)}`;
    }),
    ...drafts.map((draft) => `**${inline(draft.name)}**\n\n${fenced(draft.content)}`),
    sources.size
      ? ["Sources:", ...[...sources].map(([url, title]) => `- [${inline(title || url)}](<${url}>)`)].join("\n")
      : "",
  ].filter(Boolean).join("\n\n");
}

export function chatMarkdown(
  chat: Chat,
  messages: Message[],
  project: string | undefined,
  photosOf: PhotoPaths,
): string {
  const about = [`Created: ${chat.created_at}`, `Last message: ${chat.updated_at}`];
  if (project) about.push(`Project: ${inline(project)}`);
  const turns = visibleMessages(messages, {}).map((message) => {
    if (message.role === "user") return `## You\n\n${userText(message, photosOf(message))}`;
    const model = modelLabel(message.model, message.provider);
    return `## Karui${model ? ` (${model})` : ""}\n\n${assistantText(message.content)}`;
  });
  return `${[`# ${inline(chat.title)}`, about.map((line) => `- ${line}`).join("\n"), ...turns].join("\n\n")}\n`;
}
