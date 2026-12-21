"use client";

import { useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { type ArtifactFilter, ArtifactsView } from "@/components/app/ArtifactsView";
import type { ArtifactItem } from "@/components/app/artifacts/ArtifactGallery";
import { LibraryContext } from "@/components/wired/useLibrary";
import { setPendingFocus } from "@/lib/search/searchFocus";
import {
  getSearchIndexState,
  type IndexedArtifact,
  subscribeSearchIndex,
  syncSearchIndex,
} from "@/lib/search/searchIndex";

const keyOf = (a: IndexedArtifact): string => `${a.chatId}:${a.path}`;

export default function ArtifactsPage(): React.JSX.Element {
  const router = useRouter();
  const { raw, loading } = useContext(LibraryContext);
  const index = useSyncExternalStore(subscribeSearchIndex, getSearchIndexState, getSearchIndexState);
  const [filter, setFilter] = useState<ArtifactFilter>("all");
  const [query, setQuery] = useState("");
  const [retries, setRetries] = useState(0);

  useEffect(() => {
    if (!loading) void syncSearchIndex(raw.chats);
  }, [loading, raw.chats, retries]);

  const chats = useMemo(() => new Map(raw.chats.map((c) => [c.id, c])), [raw.chats]);
  const projectNames = useMemo(() => new Map(raw.projects.map((p) => [p.id, p.name])), [raw.projects]);

  const indexed = useMemo(() => index.indexedArtifacts()?.filter((a) => chats.has(a.chatId)) ?? null, [
    index,
    chats,
  ]);
  const syncing = index.progress !== null && !index.progress.paused;
  const artifacts = indexed === null || (indexed.length === 0 && syncing) ? null : indexed;

  const items = useMemo(
    () =>
      (artifacts ?? []).map<ArtifactItem>((artifact) => {
        const projectId = chats.get(artifact.chatId)?.project_id;
        return {
          id: keyOf(artifact),
          title: artifact.title,
          type: artifact.type,
          path: artifact.path,
          source: artifact.content,
          version: artifact.version,
          projectName: projectId ? (projectNames.get(projectId) ?? null) : null,
          updatedAt: artifact.savedAt,
        };
      }),
    [artifacts, chats, projectNames],
  );

  const normalizedQuery = query.trim().toLowerCase();
  const shown = items.filter(
    (artifact) =>
      (filter === "all" || artifact.type === filter) &&
      (!normalizedQuery || artifact.title.toLowerCase().includes(normalizedQuery)),
  );

  const open = (item: ArtifactItem) => {
    const artifact = artifacts?.find((a) => keyOf(a) === item.id);
    const chat = artifact && chats.get(artifact.chatId);
    if (!artifact || !chat) return;
    setPendingFocus({
      chatId: chat.id,
      messageId: artifact.messageId,
      terms: [],
      openArtifact: `${artifact.messageId}:${artifact.block}`,
    });
    router.push(chat.project_id ? `/projects/${chat.project_id}/${chat.id}` : `/chat/${chat.id}`);
  };

  return (
    <ArtifactsView
      artifacts={loading ? null : artifacts && shown}
      total={items.length}
      error={!syncing && index.progress?.paused && items.length === 0}
      onRetry={() => setRetries((n) => n + 1)}
      filter={filter}
      onFilter={setFilter}
      query={query}
      onQuery={setQuery}
      onOpen={open}
      onNew={() => router.push("/new")}
    />
  );
}
