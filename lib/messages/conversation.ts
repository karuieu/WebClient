export type ChatTurn = { role: "user" | "assistant"; content: string; model?: string };

export type HistoryMessage = ChatTurn & {
  id: string;
  variant_group?: string;
  decryptionFailed?: boolean;
};

type Versioned = { variant_group?: string };
type Shown<T> = T & { variant?: { index: number; total: number } };

// An edited question keeps its earlier versions, and all their answers share one group. The answers to a version
// are those saved after it and before the next version.
function answersTo<T extends Versioned>(question: T | undefined, messages: T[], group: T[]): T[] {
  if (!question?.variant_group) return group;
  const from = messages.indexOf(question);
  const next = messages.findIndex((other, i) => i > from && other.variant_group === question.variant_group);
  const own = messages.slice(from, next < 0 ? undefined : next).filter((message) => group.includes(message));
  return own.length ? own : group;
}

export function visibleMessages<T extends Versioned>(
  messages: T[],
  selection: Record<string, number>,
): Shown<T>[] {
  const out: Shown<T>[] = [];
  const seen = new Set<string>();
  let before: T | undefined;

  for (const message of messages) {
    const groupId = message.variant_group;
    if (!groupId) {
      out.push(message);
      before = message;
      continue;
    }
    if (seen.has(groupId)) continue;
    seen.add(groupId);

    const group = messages.filter((other) => other.variant_group === groupId);
    const versions = answersTo(before, messages, group);
    const selected = selection[groupId] ?? versions.length - 1;
    const index = Math.min(Math.max(0, selected), versions.length - 1);
    before = versions[index];
    out.push({ ...before, variant: { index: index + 1, total: versions.length } });
  }
  return out;
}

/** The turn with all its versions leaves the screen while a new version of it is written. */
export function withoutTurn<T extends Versioned & { id: string }>(messages: T[], turn: T[]): T[] {
  return messages.filter((message) =>
    !turn.some(({ id, variant_group }) =>
      id === message.id || (!!variant_group && variant_group === message.variant_group)
    )
  );
}

export function selectVersion<T extends Versioned & { id: string }>(
  shown: Shown<T>[],
  selection: Record<string, number>,
  id: string,
  step: -1 | 1,
): Record<string, number> {
  const message = shown.find((other) => other.id === id);
  if (!message?.variant_group || !message.variant) return selection;
  const { index, total } = message.variant;
  return { ...selection, [message.variant_group]: Math.min(total, Math.max(1, index + step)) - 1 };
}

/** Without a choice of its own, a group shows its newest version. */
export function showNewest(selection: Record<string, number>, of: Versioned[]): Record<string, number> {
  const groups = new Set(of.map(({ variant_group }) => variant_group));
  return Object.fromEntries(Object.entries(selection).filter(([group]) => !groups.has(group)));
}

/** Adds a turn saved as a new version of the turn it replaces, whose messages may not carry the group yet. */
export function withNewVersion<T extends Versioned & { id: string; role: string }>(
  messages: T[],
  replaced: { id: string }[],
  saved: T[],
): T[] {
  const ids = new Set(replaced.map(({ id }) => id));
  const grouped = messages.map((message) => {
    const version = ids.has(message.id) && saved.find(({ role }) => role === message.role);
    return version ? { ...message, variant_group: version.variant_group } : message;
  });
  return [...grouped, ...saved];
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
