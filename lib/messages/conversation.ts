export type ChatTurn = { role: "user" | "assistant"; content: string; model?: string };

export type HistoryMessage = ChatTurn & {
  id: string;
  variant_group?: string;
  decryptionFailed?: boolean;
};

export function visibleMessages<T extends { variant_group?: string }>(
  messages: T[],
  selection: Record<string, number>,
): (T & { variant?: { index: number; total: number } })[] {
  const out: (T & { variant?: { index: number; total: number } })[] = [];
  const seen = new Set<string>();

  for (const message of messages) {
    const groupId = message.variant_group;
    if (!groupId) {
      out.push(message);
      continue;
    }
    if (seen.has(groupId)) continue;
    seen.add(groupId);

    const group = messages.filter((other) => other.variant_group === groupId);
    const selected = selection[groupId] ?? group.length - 1;
    const index = Math.min(Math.max(0, selected), group.length - 1);
    out.push({ ...group[index], variant: { index: index + 1, total: group.length } });
  }
  return out;
}

// If the boundary is missing, the summary describes a conversation not on screen: valid is false and the
// caller must drop it.
export function afterSummary<T extends { id: string }>(
  messages: T[],
  boundaryId: string | undefined,
): { messages: T[]; valid: boolean } {
  if (!boundaryId) return { messages, valid: true };
  const at = messages.findIndex((message) => message.id === boundaryId);
  if (at < 0) return { messages, valid: false };
  return { messages: messages.slice(at + 1), valid: true };
}
