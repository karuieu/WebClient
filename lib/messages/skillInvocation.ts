import type { SkillForChat } from "@/lib/chat/skills";

export type SkillReference = Pick<SkillForChat, "id" | "source"> & { at?: number };

export function parseSkillReference(value: unknown): SkillReference | undefined {
  if (!value || typeof value !== "object" || !("id" in value) || !("source" in value)) return undefined;
  if (typeof value.id !== "string" || !value.id) return undefined;
  if (value.source !== "user" && value.source !== "karui") return undefined;

  const reference: SkillReference = { id: value.id, source: value.source };
  if ("at" in value && Number.isInteger(value.at) && Number(value.at) >= 0) {
    reference.at = Number(value.at);
  }
  return reference;
}

export function skillCommandName(name: string): string {
  return `/${name.trim().toLowerCase().replace(/\s+/g, "-")}`;
}
