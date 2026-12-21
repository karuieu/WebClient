import {
  type Artifact,
  artifactPath,
  type ArtifactType,
  libraryPath,
  parseArtifacts,
  planWrites,
  replaceArtifactBlocks,
  setArtifactAttrs,
} from "@/lib/artifacts/artifacts";
import { byteSize, type LibraryIndexEntry } from "@/lib/projects/projectFiles";
import { isUnverifiedAnswer } from "@/lib/messages/messageBlocks";
import type { ChatTurn } from "@/lib/messages/conversation";

const MAX_INDEXED_FILES = 20;

type ChatFileVersion = { turn: number; block: number; content: string };

type ChatFile = { path: string; title: string; type: ArtifactType; versions: ChatFileVersion[] };

function addVersion(files: Map<string, ChatFile>, artifact: Artifact, turn: number, block: number): string {
  const path = artifact.path ? artifactPath(artifact) : libraryPath(artifact, new Set(files.keys()));
  const file = files.get(path) ?? { path, title: artifact.title, type: artifact.type, versions: [] };
  file.title = artifact.title;
  file.versions.push({ turn, block, content: artifact.content });
  files.set(path, file);
  return path;
}

export function chatFiles(turns: ChatTurn[]): Map<string, ChatFile> {
  const files = new Map<string, ChatFile>();
  turns.forEach((turn, index) => {
    if (turn.role !== "assistant" || isUnverifiedAnswer(turn.content)) return;
    parseArtifacts(turn.content).artifacts.forEach((artifact, block) => {
      if (!artifact.streaming && !artifact.edit && !artifact.reason) {
        addVersion(files, artifact, index, block);
      }
    });
  });
  return files;
}

export function resolveChatArtifacts(content: string, history: ChatTurn[]): string {
  if (isUnverifiedAnswer(content)) return content;
  const closed = parseArtifacts(content).artifacts.filter((artifact) => !artifact.streaming);
  if (closed.length === 0) return content;

  const latest = [...chatFiles(history).values()].map(
    (file) => [file.path, file.versions[file.versions.length - 1].content] as const,
  );
  const writes = planWrites(closed, new Map(latest), "the file isn't in this chat");
  const attrs = writes.map((write): Record<string, string | null> | null => {
    if (write.kind === "merged") return null;
    if (write.kind === "failed") return { reason: write.reason };
    return {
      path: write.path,
      mode: null,
      changes: write.changes === undefined ? null : String(write.changes),
    };
  });
  const bodies = writes.map((write, i) => {
    if (write.kind === "merged") return null;
    if (write.kind === "write" && write.content !== closed[i].content) return write.content;
    return undefined;
  });
  return setArtifactAttrs(content, attrs, bodies);
}

/** Latest versions stay with their path; earlier ones become notes outside any tag, not tag stand-ins. */
export function collapseOldVersions<T extends ChatTurn>(turns: T[]): T[] {
  const changes = new Map<number, { attrs: Record<string, string>[]; notes: string[] }>();
  for (const file of chatFiles(turns).values()) {
    file.versions.forEach((version, i) => {
      const change = changes.get(version.turn) ?? { attrs: [], notes: [] };
      if (i < file.versions.length - 1) {
        change.notes[version.block] = `[Karui wrote v${i + 1} of ${file.path} here; a later version follows.]`;
      } else {
        change.attrs[version.block] = { path: file.path };
      }
      changes.set(version.turn, change);
    });
  }

  return turns.map((turn, index) => {
    const change = changes.get(index);
    if (!change) return turn;
    return {
      ...turn,
      content: replaceArtifactBlocks(
        setArtifactAttrs(turn.content, change.attrs),
        (block) => change.notes[block],
      ),
    };
  });
}

export function chatFileIndex(
  turns: ChatTurn[],
): { files: LibraryIndexEntry[]; contents: Map<string, string> } {
  const latest = [...chatFiles(turns).values()]
    .map((file) => ({ file, version: file.versions[file.versions.length - 1] }))
    .sort((a, b) => b.version.turn - a.version.turn)
    .slice(0, MAX_INDEXED_FILES);

  return {
    files: latest.map(({ file, version }) => ({
      id: file.path,
      path: file.path,
      size: byteSize(version.content),
      preview: file.title,
    })),
    contents: new Map(latest.map(({ file, version }) => [file.path, version.content])),
  };
}

export type LatestChatFile = {
  path: string;
  title: string;
  type: ArtifactType;
  content: string;
  version: number;
  messageId: string;
  block: number;
  savedAt: string;
};

export function latestChatFiles(
  messages: (ChatTurn & { id: string; created_at: string })[],
): LatestChatFile[] {
  return [...chatFiles(messages).values()].map((file) => {
    const last = file.versions[file.versions.length - 1];
    const message = messages[last.turn];
    return {
      path: file.path,
      title: file.title,
      type: file.type,
      content: last.content,
      version: file.versions.length,
      messageId: message.id,
      block: last.block,
      savedAt: message.created_at,
    };
  });
}
