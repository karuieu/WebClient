import { useEffect, useRef, useState, useSyncExternalStore, type ComponentProps } from "react";
import { type Message } from "@/lib/chat/chat";
import { SESSION_EXPIRED_MESSAGE } from "@/lib/core/api";
import { limitOf, statusOf } from "@/lib/core/errors";
import { verifyEnclaves } from "@/lib/chat/inference";
import { isPhalaVerified, onPhalaVerified } from "@/lib/enclave/phalaClient";
import { getModelProvider, PROVIDERS } from "@/lib/models/providers";
import type { EnclaveState } from "@/components/app/chat/ChatView";
import { openedPhoto, openPhoto } from "@/lib/chat/photos";
import { parseMessageContent, type ChatTextFile } from "@/lib/messages/vision";
import { readMentions } from "@/lib/messages/mentions";
import type { SkillReference } from "@/lib/messages/skillInvocation";
import type { ArtifactReference } from "@/lib/messages/artifactReference";
import { downloadArtifactDoc, downloadArtifactHtml, downloadArtifactSource, downloadSiteFile, parseArtifacts, siteFiles, slideCount, type Artifact } from "@/lib/artifacts/artifacts";
import { downloadArtifactPptx } from "@/lib/artifacts/slidesPptx";
import { chatFiles } from "@/lib/artifacts/chatFiles";
import type { ArtifactPanel, ArtifactVersion } from "@/components/app/chat/ArtifactPanel";
import { STOPPED_NOTICE } from "@/lib/messages/blocks";
import { parseMessageBlocks } from "@/lib/messages/messageBlocks";
import { splitQuote } from "@/lib/messages/quote";
import { modelLabel } from "@/lib/models/modelName";
import type { PageCard } from "@/lib/messages/pageCard";
import type { PageCardData } from "@/components/app/chat/PageCard";
import { draftStatus, parseSkillDrafts, type Skill, type SkillDraft } from "@/lib/chat/skills";
import { parseQuestions } from "@/lib/messages/questions";
import type { AnswerActivity } from "@/lib/chat/answerTools";
import type { ArtifactChange, ArtifactData, MessageData, MessageMention, SkillDraftData } from "@/components/app/chat/Messages";
import type { QuestionData } from "@/components/app/chat/Questions";
import { textSize } from "@/lib/ui/formatBytes";


export function resetTime(iso?: string | Date | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" });
}

export function errorText(error: unknown, fallback: string): string {
  const msg = error instanceof Error ? error.message : fallback;
  const limit = limitOf(error);
  const at = resetTime(limit.resetAt);
  const reset = at ? ` It resets at ${at}.` : "";
  const buy = " Buy credits in Settings to keep going.";
  if (limit.code === "free_token_limit") return `You've used today's free allowance.${reset}${buy}`;
  if (limit.code === "pro_token_limit") return `You've used this billing period's Pro allowance.${buy}`;
  if (limit.code === "max_token_limit") return `You've used this billing period's Max allowance.${buy}`;
  if (limit.code === "renewal_pending") return `Your allowance resets when your subscription renews.${buy}`;
  const status = statusOf(error);
  if (status === 400) return "That request didn't go through. Please try again.";
  if (status === 401 || msg.includes("unauthorized")) return SESSION_EXPIRED_MESSAGE;
  return msg;
}

/** `savedHere`: saves made by hand on this page, which a message's tag can't record (messages aren't rewritten). */
type ChatLibrary = { paths: ReadonlySet<string>; savedHere: ReadonlyMap<string, string>; saving: string | null };

function changeOf(artifact: Artifact): ArtifactChange | undefined {
  if (artifact.saved === "updated") return { kind: "updated" };
  if (artifact.saved === "edited") return { kind: "edited", count: artifact.changes ?? 1 };
  // A failed save of a new file has no reason: its card offers Save to Library instead.
  if (artifact.saved === "failed" && artifact.reason) return { kind: "failed", reason: artifact.reason };
  return undefined;
}

function libraryOf(key: string, artifact: Artifact, library: ChatLibrary): ArtifactData["library"] {
  const tagged = artifact.saved && artifact.saved !== "failed" ? artifact.path : undefined;
  const path = library.savedHere.get(key) ?? tagged ?? (artifact.edit ? artifact.path : undefined);
  const change = changeOf(artifact);
  return { path: path ?? "", saved: path !== undefined && library.paths.has(path), saving: library.saving === key, change };
}

type ChatFileView = { path: string; version: number; history: ArtifactVersion[]; latestCard: string };

/** An artifact as a card shows it; `file` only in chats outside a project. */
export type ShownArtifact = Artifact & { file?: ChatFileView };

// Keyed like the cards: message id and the block's place in it.
function chatFileViews(messages: ShownMessage[]): Map<string, ChatFileView> {
  const views = new Map<string, ChatFileView>();
  for (const file of chatFiles(messages).values()) {
    const history = file.versions.map((v, i) => ({ number: i + 1, content: v.content, savedAt: messages[v.turn].created_at }));
    const cardOf = (v: (typeof file.versions)[number]) => `${messages[v.turn].id}:${v.block}`;
    const latestCard = cardOf(file.versions[file.versions.length - 1]);
    file.versions.forEach((v, i) => views.set(cardOf(v), { path: file.path, version: i + 1, history, latestCard }));
  }
  return views;
}

function chatOf(artifact: ShownArtifact): ArtifactData["chat"] {
  if (artifact.reason) return { change: { kind: "failed", reason: artifact.reason } };
  if (!artifact.file) return undefined;
  return { version: artifact.file.version, change: artifact.changes ? { kind: "edited", count: artifact.changes } : undefined };
}

function fileCount(artifact: ShownArtifact): number | undefined {
  const files = artifact.type === "html" && !artifact.edit ? siteFiles(artifact.content) : null;
  return files ? Object.values(files).filter(Boolean).length : undefined;
}

function artifactsOf(id: string, artifacts: ShownArtifact[], library?: ChatLibrary): ArtifactData[] {
  return artifacts.map((a, i) => {
    const key = `${id}:${i}`;
    return {
      id: key,
      title: a.title,
      type: a.type,
      path: a.file?.path ?? a.path,
      files: fileCount(a),
      slides: a.type === "slides" && !a.edit ? slideCount(a.content) : undefined,
      edit: a.edit,
      streaming: a.streaming,
      library: library && libraryOf(key, a, library),
      chat: library ? undefined : chatOf(a),
    };
  });
}

function panelDataOf(id: string, current: ShownArtifact, versionsBack: number): ComponentProps<typeof ArtifactPanel>["artifact"] {
  const { title, type, streaming, file } = current;
  if (!file) return { id, title, type, source: current.content, path: current.path, streaming };
  const history = file.history.slice(-(versionsBack + 1));
  const latest = history[history.length - 1];
  // A new version from Karui starts the panel's own edits afresh.
  return { id: `chat:${file.path}:${latest.number}`, title, type, source: latest.content, path: file.path, history, openAt: file.version };
}

/** While a chat's file is open, a new version Karui writes of it opens in its place; an older card opened by hand stays. */
export function useFollowNewVersions(current: ShownArtifact | undefined, open: (id: string) => void): void {
  const seen = useRef<{ path: string; latestCard: string } | null>(null);
  const path = current?.file?.path;
  const latestCard = current?.file?.latestCard;
  useEffect(() => {
    if (!path || !latestCard) {
      seen.current = null;
      return;
    }
    const before = seen.current;
    seen.current = { path, latestCard };
    if (before?.path === path && before.latestCard !== latestCard) open(latestCard);
  }, [path, latestCard, open]);
}

/** `versionsBack` limits the versions of a chat's file the panel lists besides the latest. */
export function artifactPanelOf(
  id: string | null,
  current: ShownArtifact | undefined,
  onClose: () => void,
  versionsBack = Infinity,
): ComponentProps<typeof ArtifactPanel> {
  const download = (save: (artifact: Artifact) => void | Promise<void>) => (source: string) => {
    if (current) void save({ ...current, content: source });
  };
  return {
    artifact: id && current ? panelDataOf(id, current, versionsBack) : null,
    onClose,
    onDownloadHtml: download(downloadArtifactHtml),
    onDownloadDoc: download(downloadArtifactDoc),
    onDownloadSource: download(downloadArtifactSource),
    onDownloadFile: downloadSiteFile,
    onDownloadPptx: download(downloadArtifactPptx),
  };
}

// Offsets count the typed text, which follows the quote.
function userMentions(text: string, skill?: SkillReference, artifacts: ArtifactReference[] = []): { text: string; mentions: MessageMention[] } {
  const skillLabel = skill?.at !== undefined ? /^\/\S+/.exec(text.slice(skill.at))?.[0] : undefined;
  const labelled: { label: string; mention: MessageMention }[] = [
    ...(skill?.at !== undefined && skillLabel ? [{ label: skillLabel, mention: { at: skill.at, label: skillLabel, kind: "skill" as const, id: skill.id, source: skill.source } }] : []),
    ...artifacts.flatMap(({ at, chatId, path, title, type }) => (at === undefined ? [] : [{
      label: `@${title}`,
      mention: { at, label: title, kind: "artifact" as const, chatId, path, type },
    }])),
  ];
  const read = readMentions(text, labelled.map(({ label, mention }) => ({ at: mention.at, label })));
  return {
    text: read.text,
    mentions: labelled.flatMap(({ mention }, i) => {
      const at = read.offsets[i];
      return at === null ? [] : [{ ...mention, at }];
    }),
  };
}

export function toUser(m: Message): MessageData {
  const parsed = parseMessageContent(m.content);
  const { quote, text: typed } = splitQuote(parsed.text);
  const { text, mentions } = userMentions(typed, parsed.skill, parsed.artifacts);
  return {
    id: m.id,
    role: "user",
    text,
    mentions,
    quote,
    images: parsed.images.map((image) =>
      "data" in image
        ? { src: image.data, name: image.name }
        : { id: image.id, name: image.name, opened: () => openedPhoto(image.id), open: () => openPhoto(m.chat_id, m.id, image) },
    ),
    files: parsed.files.map((f: ChatTextFile) => ({ name: f.name, content: f.content, meta: textSize(f.content) })),
    decryptionFailed: m.decryptionFailed,
  };
}

type AssistantData = Extract<MessageData, { role: "assistant" }>;

// What the chat knows about the user's saved skills, to label each drafted skill as new, an update or already saved.
type SkillContext = { saved: Skill[]; saving: string | null };
const NO_SKILLS: SkillContext = { saved: [], saving: null };

function skillsOf(id: string, drafts: SkillDraft[], skills: SkillContext): SkillDraftData[] {
  return drafts.map((d, i) => {
    const key = `${id}:skill:${i}`;
    return { ...d, id: key, name: d.name || "New skill", status: draftStatus(d, skills.saved).status, saving: skills.saving === key };
  });
}

function visibleReplyText(text: string): string {
  return parseQuestions(parseSkillDrafts(text).text).text;
}

export type CardImage = { state: "loading" } | { state: "shown"; src: string } | { state: "failed" };
export type CardImages = ReadonlyMap<string, CardImage>;

const dayLabel = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" });
const dateLabel = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

// A day (2026-11-16) names the day the data holds for; a moment is when the source last updated it.
function asOfLabel(asOf: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(asOf)) return dateLabel.format(new Date(`${asOf}T00:00:00Z`));
  const at = new Date(asOf);
  return Number.isNaN(at.getTime()) ? "" : `updated ${at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}

function cardImageView(address: string | undefined, images: CardImages): PageCardData["image"] {
  const image = address ? (images.get(address) ?? { state: "loading" as const }) : undefined;
  return image?.state === "failed" ? undefined : image;
}

export function pageCardView(card: PageCard, images: CardImages): PageCardData {
  const { weather, exchange } = card;
  return {
    title: card.title,
    description: card.description,
    image: cardImageView(card.image, images),
    photos: card.photos?.flatMap(({ caption, image }) => {
      const view = cardImageView(image, images);
      return view ? [{ caption, image: view }] : [];
    }),
    source: card.source,
    asOf: card.asOf && (asOfLabel(card.asOf) || undefined),
    exchange,
    weather: weather && {
      icon: weather.icon,
      temperature: `${weather.temperature}°`,
      condition: weather.condition.charAt(0).toUpperCase() + weather.condition.slice(1),
      days: weather.days.map((day) => ({
        label: dayLabel.format(new Date(`${day.date}T12:00:00Z`)),
        icon: day.icon,
        high: `${day.high}°`,
        low: `${day.low}°`,
      })),
    },
  };
}

export function toAssistant(
  id: string,
  content: string,
  extra: Partial<AssistantData>,
  skills: SkillContext = NO_SKILLS,
  library?: ChatLibrary,
  files?: ReadonlyMap<string, ChatFileView>,
  images: CardImages = new Map(),
): { message: AssistantData; artifacts: ShownArtifact[]; cardImages: string[] } {
  const { artifacts: parsed, text } = parseArtifacts(content);
  const artifacts = parsed.map((a, i) => ({ ...a, file: files?.get(`${id}:${i}`) }));
  const stopped = text.includes(STOPPED_NOTICE);
  const { steps, answer, preparation, timeline } = parseMessageBlocks(text.replaceAll(STOPPED_NOTICE, ""));
  const { drafts, text: withoutDrafts } = parseSkillDrafts(answer);
  const { questions, text: shown } = parseQuestions(withoutDrafts);
  const last = timeline?.at(-1);
  const chronological = timeline?.slice(0, last?.kind === "message" ? -1 : undefined).map((segment) => segment.kind === "message"
    ? { ...segment, text: visibleReplyText(segment.text) }
    : segment);
  const finalText = timeline ? (last?.kind === "message" ? visibleReplyText(last.text) : "") : shown;
  const prose = timeline?.filter((segment) => segment.kind === "message").map((segment) => visibleReplyText(segment.text)).join("\n\n") ?? shown;
  const thoughts = steps.filter((step) => step.kind === "thought").map((step) => step.text).join("\n\n");
  return {
    message: {
      id,
      role: "assistant" as const,
      text: finalText,
      copyText: prose || thoughts,
      stopped,
      steps,
      pages: steps.flatMap((step) => (step.kind === "page" && step.card ? [{ url: step.url, card: pageCardView(step.card, images) }] : [])),
      preparation: chronological ?? preparation,
      artifacts: artifactsOf(id, artifacts, library),
      skills: skillsOf(id, drafts, skills),
      questions,
      ...extra,
    },
    artifacts,
    cardImages: steps.flatMap((step) => (step.kind === "page" && step.card
      ? [...(step.card.image ? [step.card.image] : []), ...(step.card.photos ?? []).map(({ image }) => image)]
      : [])),
  };
}

export type Streaming = { content: string; activity: AnswerActivity | null; thinkingSince?: number | null; phase?: "streaming" | "saving" | "error"; error?: string } | null;

// The thinking counter advances as reasoning tokens re-render the stream.
function streamStatus(stream: NonNullable<Streaming>): string | null {
  if (stream.phase === "saving") return "Saving reply";
  if (stream.activity) return activityStatus(stream.activity);
  if (stream.thinkingSince == null) return null;
  return `Thinking · ${Math.floor((Date.now() - stream.thinkingSince) / 1000)}s`;
}

function activityStatus(activity: AnswerActivity): string {
  if (activity.kind === "search") return "Searching the web";
  try {
    return `Reading ${new URL(activity.url).hostname.replace(/^www\./, "")}`;
  } catch {
    return "Reading a page";
  }
}

type ShownMessage = Message & { variant?: { index: number; total: number } };

export function toViewData(
  messages: ShownMessage[],
  stream: Streaming,
  skills: SkillContext = NO_SKILLS,
  library?: ChatLibrary,
  images: CardImages = new Map(),
): { data: MessageData[]; artifacts: Map<string, ShownArtifact>; imageAddresses: string[] } {
  const byId = new Map<string, ShownArtifact>();
  const imageAddresses: string[] = [];
  const files = library ? undefined : chatFileViews(messages);
  const data: MessageData[] = messages.map((m) => {
    if (m.role === "user") return toUser(m);
    const { message, artifacts, cardImages } = toAssistant(m.id, m.content, {
      model: modelLabel(m.model, m.provider),
      variant: m.variant,
      decryptionFailed: m.decryptionFailed,
    }, skills, library, files, images);
    artifacts.forEach((a, i) => byId.set(`${m.id}:${i}`, a));
    imageAddresses.push(...cardImages);
    return message;
  });
  if (stream) {
    // No Library state while streaming: the note is saved only after the answer ends.
    const { message, artifacts, cardImages } = toAssistant("streaming", stream.content, {
      streaming: stream.phase !== "error",
      status: streamStatus(stream),
      error: stream.error,
      retryLabel: stream.error ? "Retry save" : undefined,
    }, skills, undefined, undefined, images);
    artifacts.forEach((a, i) => byId.set(`streaming:${i}`, a));
    imageAddresses.push(...cardImages);
    data.push(message);
  }
  return { data, artifacts: byId, imageAddresses };
}

/** The questions Karui is waiting on: those of the latest message, once it has finished and unless the user skipped them. */
export function pendingQuestions(data: MessageData[], skipped: string | null): { id: string; questions: QuestionData[] } | null {
  const last = data[data.length - 1];
  if (last?.role !== "assistant" || last.streaming || last.error || !last.questions?.length || last.id === skipped) return null;
  return { id: last.id, questions: last.questions };
}

let openChatEnclave: (() => void) | null = null;

/** Opens the enclave panel of the chat on screen; false when no chat is on screen. */
export function showChatEnclave(): boolean {
  openChatEnclave?.();
  return openChatEnclave !== null;
}

/** An open artifact takes the enclave panel's place; opening the panel closes the artifact. */
export function useEnclave(model: string, streaming: boolean, artifact?: { open: boolean; close: () => void }): EnclaveState | undefined {
  const verified = useSyncExternalStore(onPhalaVerified, isPhalaVerified, () => false);
  const [open, setOpen] = useState(false);
  const closeArtifact = artifact?.close;
  const provider = getModelProvider(model);
  useEffect(() => {
    if (!provider) return;
    const show = (): void => {
      closeArtifact?.();
      setOpen(true);
    };
    openChatEnclave = show;
    return () => {
      if (openChatEnclave === show) openChatEnclave = null;
    };
  }, [closeArtifact, provider]);
  if (!provider) return undefined;
  return {
    provider: PROVIDERS[provider].name,
    state: verified ? "verified" : streaming ? "verifying" : "unverified",
    panel: {
      model,
      verify: () => verifyEnclaves(model, provider),
      open: open && !artifact?.open,
      onOpenChange: (next) => {
        if (next) artifact?.close();
        setOpen(next);
      },
    },
  };
}
