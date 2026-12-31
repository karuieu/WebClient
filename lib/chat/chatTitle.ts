import { getChat, renameChat, setChatBrief, type TurnRequest } from "@/lib/chat/chat";
import { nameChat } from "@/lib/chat/helperPhases";
import { HELPER_PROVIDER } from "@/lib/models/providers";
import { accountSettingKey } from "@/lib/account/session";
import { chatRenamed, chatsChanged } from "@/lib/core/events";

export type ChatTitleMode = "ai" | "first-message";

const MODE_KEY = "karui_chat_title_mode";
const DEFAULT_MODE: ChatTitleMode = "ai";

const TITLE_MAX_CHARS = 60;

export function getChatTitleMode(): ChatTitleMode {
  if (typeof window === "undefined") return DEFAULT_MODE;
  try {
    const raw = window.localStorage.getItem(accountSettingKey(MODE_KEY));
    return raw === "ai" || raw === "first-message" ? raw : DEFAULT_MODE;
  } catch {
    return DEFAULT_MODE;
  }
}

export function setChatTitleMode(mode: ChatTitleMode): void {
  try {
    window.localStorage.setItem(accountSettingKey(MODE_KEY), mode);
  } catch {}
}

export function clipTitle(text: string): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  if (oneLine.length <= TITLE_MAX_CHARS) return oneLine;
  return oneLine.slice(0, TITLE_MAX_CHARS).trimEnd() + "…";
}

async function applyChatTitle(chatId: string, title: string): Promise<void> {
  const cleaned = clipTitle(title);
  if (!cleaned) return;
  try {
    const chat = await getChat(chatId);
    if (chat.title && chat.title !== "New chat") return;

    await renameChat(chatId, cleaned);
    chatRenamed.emit({ id: chatId, title: cleaned });
    chatsChanged.emit();
  } catch {}
}

// A separate request, because the answering model gets its own thoughts back: asked for a title in the first
// answer, it went on planning titles in every later one.
export async function nameNewChat(chatId: string, request: TurnRequest): Promise<void> {
  const ownTitle = request.content.trim() || request.images[0]?.name || "";
  const wantsTitle = getChatTitleMode() === "ai";
  if (!wantsTitle) void applyChatTitle(chatId, ownTitle);
  try {
    const wantsBrief = Boolean((await getChat(chatId)).project_id);
    if (!wantsTitle && !wantsBrief) return;
    const name = await nameChat(HELPER_PROVIDER, request).catch(() => null);
    if (wantsTitle) await applyChatTitle(chatId, name?.title || ownTitle);
    if (wantsBrief && name?.brief) {
      await setChatBrief(chatId, name.brief);
      chatsChanged.emit();
    }
  } catch {}
}
