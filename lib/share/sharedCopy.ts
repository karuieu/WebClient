import { parseArtifacts } from "@/lib/artifacts/artifacts";
import type { Message } from "@/lib/chat/chat";
import { parseSkillDrafts } from "@/lib/chat/skills";
import { removeBlocks, STOPPED_NOTICE, stripReasoning } from "@/lib/messages/blocks";
import { type MessageStep, parseMessageBlocks } from "@/lib/messages/messageBlocks";
import { parseQuestions } from "@/lib/messages/questions";
import { splitQuote } from "@/lib/messages/quote";
import { stripMemoryNotes, stripToolCalls } from "@/lib/messages/streamTags";
import { type ChatImage, parseMessageContent, type StoredPhoto } from "@/lib/messages/vision";
import {
  type SharedChat,
  type SharedMessage,
  type SharedPart,
  type SharedStep,
  withoutPictures,
} from "@/lib/share/sharedChat";

export type PhotoToShare = { key: string; id: string; messageId: string; image: ChatImage | StoredPhoto };

type ChatToShare = Pick<Message, "id" | "role" | "content" | "decryptionFailed">;

const nothing = (): null => null;

const SHARED_STEPS: {
  [Kind in MessageStep["kind"]]: (step: Extract<MessageStep, { kind: Kind }>) => SharedStep | null;
} = {
  search: ({ sources }) => (sources.length ? { kind: "search", sources } : null),
  page: ({ url, title, status, card, from }) => {
    if (status !== "ok" || from === "extension") return null;
    return { kind: "page", url, title, ...(card && { card: withoutPictures(card) }) };
  },
  skills: ({ names }) => ({ kind: "skills", names }),
  thought: nothing,
  vision: nothing,
  memory: nothing,
  memoryRead: nothing,
  notice: nothing,
  tool: nothing,
  files: nothing,
  artifacts: nothing,
  version: nothing,
};

function sharedStep(step: MessageStep): SharedStep | null {
  const share = SHARED_STEPS[step.kind] as (step: MessageStep) => SharedStep | null;
  return share(step);
}

const APP_TAGS = [
  "search",
  "vision",
  "notice",
  "memory_write",
  "memory_read",
  "tool",
  "library",
  "skills_used",
  "artifacts_read",
  "fetched_page",
  "kept_version",
];
// A block of the app holds JSON, so a page that uses <search> or <library> as its own tag keeps it.
const appBlocks = (tags: string[]): RegExp => new RegExp(`<(${tags.join("|")})>\\s*\\{[\\s\\S]*?\\}\\s*</\\1>`, "g");
const ANY_APP_BLOCK = appBlocks(APP_TAGS);
const HIDDEN_BLOCK = appBlocks(APP_TAGS.filter((tag) => !["search", "skills_used", "fetched_page"].includes(tag)));

function visibleText(text: string): string {
  return parseQuestions(parseSkillDrafts(stripToolCalls(stripMemoryNotes(text))).text).text;
}

function fileName(path: string | undefined): string | undefined {
  return path?.split("/").at(-1) || undefined;
}

// Hidden blocks go before the artifacts are read: an artifact cut off halfway takes in everything after it.
function sharedAnswer(content: string): SharedMessage {
  const shown = removeBlocks(stripReasoning(content), ["helper_message"]).replace(HIDDEN_BLOCK, "");
  const { artifacts, text } = parseArtifacts(shown);
  const { steps, answer, timeline } = parseMessageBlocks(text);
  const segments = timeline ?? [
    { kind: "processing" as const, steps },
    { kind: "message" as const, text: answer },
  ];
  return {
    role: "assistant",
    parts: segments.flatMap((segment): SharedPart[] => {
      if (segment.kind === "message") {
        const visible = visibleText(segment.text);
        return visible ? [{ kind: "text", text: visible }] : [];
      }
      const shared = segment.steps.flatMap((step) => sharedStep(step) ?? []);
      return shared.length ? [{ kind: "steps", steps: shared }] : [];
    }),
    artifacts: artifacts
      .filter((artifact) => !artifact.edit && !artifact.reason)
      .map(({ title, type, path, content: body }) => ({
        title,
        type,
        ...(path && { path: fileName(path) }),
        content: body.replace(ANY_APP_BLOCK, "").trim(),
      })),
    stopped: content.includes(STOPPED_NOTICE),
  };
}

export function sharedCopy(
  title: string,
  messages: ChatToShare[],
  attachments: boolean,
  photoId: (key: string) => string,
): { chat: SharedChat; photos: PhotoToShare[] } {
  const photos: PhotoToShare[] = [];
  const shared = messages.filter((message) => !message.decryptionFailed).map((message): SharedMessage => {
    if (message.role === "assistant") return sharedAnswer(message.content);
    const { text: whole, images, files } = parseMessageContent(message.content);
    const { quote, text } = splitQuote(whole);
    const pictures = attachments
      ? images.map((image, index) => {
        const key = "data" in image ? `${message.id}:${index}` : image.id;
        const id = photoId(key);
        photos.push({ key, id, messageId: message.id, image });
        return { id, name: image.name, mime: image.mime };
      })
      : [];
    return {
      role: "user",
      text,
      ...(quote && { quote }),
      photos: pictures,
      files: attachments ? files.map(({ name, content }) => ({ name, content })) : [],
    };
  });
  return { chat: { version: 1, title, messages: shared }, photos };
}
