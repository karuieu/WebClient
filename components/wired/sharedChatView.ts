import type { ArtifactData, MessageData } from "@/components/app/chat/Messages";
import type { PhotoSource } from "@/components/app/chat/Photo";
import { pageCardView } from "@/components/wired/pageCardView";
import { siteFiles, slideCount } from "@/lib/artifacts/artifacts";
import type { MessageStep, PreparationSegment } from "@/lib/messages/messageBlocks";
import type { StoredPhoto } from "@/lib/messages/vision";
import type { SharedArtifact, SharedChat, SharedMessage, SharedStep } from "@/lib/share/sharedChat";
import { textSize } from "@/lib/ui/formatBytes";

const NO_IMAGES = new Map();

function toStep(step: SharedStep): MessageStep {
  if (step.kind === "search") return { ...step, query: "" };
  return step.kind === "page" ? { ...step, status: "ok" } : step;
}

function toArtifact(id: string, { title, type, path, content }: SharedArtifact): ArtifactData {
  const files = type === "html" ? siteFiles(content) : null;
  return {
    id,
    title,
    type,
    path,
    files: files ? Object.values(files).filter(Boolean).length : undefined,
    slides: type === "slides" ? slideCount(content) : undefined,
  };
}

function toAnswer(id: string, { parts, artifacts, stopped }: Extract<SharedMessage, { role: "assistant" }>): MessageData {
  const segments = parts.map((part): PreparationSegment =>
    part.kind === "text"
      ? { kind: "message", text: part.text }
      : { kind: "processing", steps: part.steps.map(toStep) }
  );
  const steps = segments.flatMap((segment) => (segment.kind === "processing" ? segment.steps : []));
  const texts = segments.flatMap((segment) => (segment.kind === "message" ? segment.text : []));
  const last = segments.at(-1);
  const before = last?.kind === "message" ? segments.slice(0, -1) : segments;
  return {
    id,
    role: "assistant",
    text: last?.kind === "message" ? last.text : "",
    copyText: texts.join("\n\n"),
    stopped,
    steps,
    preparation: before.some((segment) => segment.kind === "message") ? before : undefined,
    pages: parts.flatMap((part) => (part.kind === "steps" ? part.steps : [])).flatMap((step) =>
      step.kind === "page" && step.card ? [{ url: step.url, card: pageCardView(step.card, NO_IMAGES) }] : []
    ),
    artifacts: artifacts.map((artifact, i) => toArtifact(`${id}:${i}`, artifact)),
  };
}

export function sharedMessages(
  { messages }: SharedChat,
  photo: (photo: StoredPhoto) => PhotoSource,
): { data: MessageData[]; artifacts: Map<string, SharedArtifact> } {
  const artifacts = new Map<string, SharedArtifact>();
  const data = messages.map((message, index): MessageData => {
    const id = String(index);
    if (message.role === "assistant") {
      message.artifacts.forEach((artifact, i) => artifacts.set(`${id}:${i}`, artifact));
      return toAnswer(id, message);
    }
    return {
      id,
      role: "user",
      text: message.text,
      quote: message.quote,
      images: message.photos.map(photo),
      files: message.files.map((file) => ({ ...file, meta: textSize(file.content) })),
    };
  });
  return { data, artifacts };
}
