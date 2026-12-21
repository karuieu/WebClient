import type { ArtifactType } from "@/lib/artifacts/artifacts";

export type ArtifactReference = {
  chatId: string;
  path: string;
  title: string;
  type: ArtifactType;
  at?: number;
};

export function parseArtifactReferences(value: unknown): ArtifactReference[] | undefined {
  if (!Array.isArray(value)) return undefined;

  const references: ArtifactReference[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const { chatId, path, title, type, at } = item as Record<string, unknown>;
    if (typeof chatId !== "string" || !chatId) continue;
    if (typeof path !== "string" || !path) continue;
    if (typeof title !== "string") continue;
    if (type !== "markdown" && type !== "html" && type !== "code" && type !== "slides") continue;

    const reference: ArtifactReference = { chatId, path, title, type };
    if (Number.isInteger(at) && Number(at) >= 0) reference.at = Number(at);
    references.push(reference);
  }
  return references.length ? references : undefined;
}
