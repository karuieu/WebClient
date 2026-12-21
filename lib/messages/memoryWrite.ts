import { blocksOf, type MemoryWrite } from "@/lib/messages/blocks";
import { parseFields, type Fields } from "@/lib/core/json";

export const MEMORY_WRITE_LABEL_PROPOSAL = "[Memory suggestion made during this conversation]";
export const MEMORY_WRITE_LABEL_EDIT = "[Memory already updated during this conversation]";

export function parseMemoryWrite(data: Fields): MemoryWrite | null {
  if (data.action !== "edit" && data.action !== "proposal") return null;
  if (typeof data.text !== "string" || !data.text.trim()) return null;

  const optional = (value: unknown): string | null => {
    return typeof value === "string" && value.trim() ? value : null;
  };

  return {
    action: data.action,
    file_id: optional(data.file_id),
    category: optional(data.category),
    file: optional(data.file),
    text: data.text,
  };
}

function parseMemoryWriteJSON(json: string): MemoryWrite | null {
  const data = parseFields(json);
  return data && parseMemoryWrite(data);
}

export function memoryWriteBlocks(content: string): MemoryWrite[] {
  return blocksOf(content, "memory_write").flatMap((json) => parseMemoryWriteJSON(json) ?? []);
}

export function annotateMemoryWrites(content: string): string {
  return content.replace(/<memory_write>([\s\S]*?)<\/memory_write>/g, (_, json: string) => {
    const write = parseMemoryWriteJSON(json);
    if (!write) return "";
    const where = write.file ? ` (file: ${write.category ?? "?"} / ${write.file})` : "";
    const label = write.action === "edit" ? MEMORY_WRITE_LABEL_EDIT : MEMORY_WRITE_LABEL_PROPOSAL;
    return `\n${label}${where}: ${write.text}\n`;
  });
}
