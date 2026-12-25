import { apiJSON } from "@/lib/core/api";

export interface RawMessage {
  id: string;
  chat_id: string;
  role: "user" | "assistant";
  encrypted_content: string;
  model?: string;
  provider?: string;
  variant_group?: string;
  pinned: boolean;
  tokens?: number;
  created_at: string;
}

// The most the server reads in one request.
const CHATS_PER_READ = 100;

/** The encrypted messages of many chats. A chat that is gone has no entry. */
export async function readMessageRows(chatIds: string[]): Promise<Map<string, RawMessage[]>> {
  const rows = new Map<string, RawMessage[]>();
  let pending = chatIds;
  while (pending.length) {
    const { chats, skipped } = await apiJSON<{
      chats: { chat_id: string; messages: RawMessage[] }[];
      skipped: string[];
    }>("/api/chats/messages/read", {
      method: "POST",
      body: JSON.stringify({ chat_ids: pending.slice(0, CHATS_PER_READ) }),
    });
    for (const chat of chats) rows.set(chat.chat_id, chat.messages);
    pending = [...(chats.length ? skipped : []), ...pending.slice(CHATS_PER_READ)];
  }
  return rows;
}
