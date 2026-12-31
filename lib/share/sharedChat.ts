import type { ArtifactType } from "@/lib/artifacts/artifacts";
import { type Fields, isFields, parseFields, strings } from "@/lib/core/json";
import { type PageCard, parsePageCard } from "@/lib/messages/pageCard";
import type { ChatTextFile, StoredPhoto } from "@/lib/messages/vision";

export type SharedStep =
  | { kind: "search"; sources: { title: string; url: string }[] }
  | { kind: "page"; url: string; title: string; card?: PageCard }
  | { kind: "skills"; names: string[] };

export type SharedPart = { kind: "text"; text: string } | { kind: "steps"; steps: SharedStep[] };

export type SharedArtifact = { title: string; type: ArtifactType; path?: string; content: string };

export type SharedMessage =
  | { role: "user"; text: string; quote?: string; photos: StoredPhoto[]; files: ChatTextFile[] }
  | { role: "assistant"; parts: SharedPart[]; artifacts: SharedArtifact[]; stopped: boolean };

export type SharedChat = { version: 1; title: string; messages: SharedMessage[] };

// The pictures of a card load through the enclave on the reader's side, and a shared page calls nothing.
export function withoutPictures({ title, description, weather, exchange, source, asOf }: PageCard): PageCard {
  return { title, description, weather, exchange, source, asOf };
}

const PICTURE_TYPE = /^image\/[\w.+-]+$/;
const WEB_ADDRESS = /^https?:\/\//i;

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function fieldsIn(value: unknown): Fields[] {
  return Array.isArray(value) ? value.filter(isFields) : [];
}

function readStep(step: Fields): SharedStep[] {
  if (step.kind === "skills") return [{ kind: "skills", names: strings(step.names) }];
  if (step.kind === "search") {
    const sources = fieldsIn(step.sources)
      .map((source) => ({ title: text(source.title), url: text(source.url) }))
      .filter(({ url }) => WEB_ADDRESS.test(url));
    return sources.length ? [{ kind: "search", sources }] : [];
  }
  if (step.kind !== "page" || !WEB_ADDRESS.test(text(step.url))) return [];
  const card = parsePageCard(step.card);
  return [{
    kind: "page",
    url: text(step.url),
    title: text(step.title),
    ...(card && { card: withoutPictures(card) }),
  }];
}

function readPart(part: Fields): SharedPart[] {
  if (part.kind === "text") return [{ kind: "text", text: text(part.text) }];
  return part.kind === "steps" ? [{ kind: "steps", steps: fieldsIn(part.steps).flatMap(readStep) }] : [];
}

function readArtifact(artifact: Fields): SharedArtifact[] {
  const { type } = artifact;
  if (type !== "markdown" && type !== "html" && type !== "code" && type !== "slides") return [];
  const path = text(artifact.path);
  return [{ title: text(artifact.title), type, ...(path && { path }), content: text(artifact.content) }];
}

function readMessage(message: Fields): SharedMessage[] {
  if (message.role === "assistant") {
    return [{
      role: "assistant",
      parts: fieldsIn(message.parts).flatMap(readPart),
      artifacts: fieldsIn(message.artifacts).flatMap(readArtifact),
      stopped: message.stopped === true,
    }];
  }
  if (message.role !== "user") return [];
  const quote = text(message.quote);
  return [{
    role: "user",
    text: text(message.text),
    ...(quote && { quote }),
    photos: fieldsIn(message.photos)
      .map((photo) => ({ id: text(photo.id), name: text(photo.name), mime: text(photo.mime) }))
      .filter(({ mime }) => PICTURE_TYPE.test(mime)),
    files: fieldsIn(message.files).map((file) => ({ name: text(file.name), content: text(file.content) })),
  }];
}

export function readSharedChat(json: string): SharedChat {
  const chat = parseFields(json);
  if (chat?.version !== 1) throw new Error("This is not a shared chat.");
  return { version: 1, title: text(chat.title), messages: fieldsIn(chat.messages).flatMap(readMessage) };
}
