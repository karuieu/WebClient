"use client";

import * as React from "react";
import type {
  ComposerArtifact,
  ComposerArtifacts,
  SelectedArtifact,
} from "@/components/app/ComposerCommands";
import { getSearchIndexState, subscribeSearchIndex, syncSearchIndex } from "@/lib/search/searchIndex";
import { LibraryContext } from "@/components/wired/useLibrary";

const getIdleIndex = () => null;
const subscribeIdle = () => () => {};

export function useArtifactMentions(enabled: boolean): {
  props: ComposerArtifacts | undefined;
  selected: SelectedArtifact[];
  setSelected: (artifacts: SelectedArtifact[]) => void;
} {
  const { raw, loading } = React.useContext(LibraryContext);
  const [selected, setSelected] = React.useState<SelectedArtifact[]>([]);
  const [opened, setOpened] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);
  const active = enabled && opened;
  const index = React.useSyncExternalStore(
    active ? subscribeSearchIndex : subscribeIdle,
    active ? getSearchIndexState : getIdleIndex,
    getIdleIndex,
  );
  const open = React.useCallback(() => setOpened(true), []);

  React.useEffect(() => {
    if (active && !loading) void syncSearchIndex(raw.chats);
  }, [active, loading, raw.chats, attempt]);

  const items = React.useMemo((): ComposerArtifact[] | null => {
    if (loading || !index) return null;
    const chats = new Map(raw.chats.map((chat) => [chat.id, chat]));
    const projects = new Map(raw.projects.map((project) => [project.id, project.name]));
    return index.indexedArtifacts()?.flatMap(({ chatId, path, title, type }) => {
      const chat = chats.get(chatId);
      if (!chat) return [];
      const detail = (chat.project_id && projects.get(chat.project_id)) || chat.title;
      return [{ chatId, path, title, type, detail }];
    }) ?? null;
  }, [index, loading, raw.chats, raw.projects]);

  const noItems = !items?.length;
  let catalog: ComposerArtifacts["catalog"];
  if (noItems && index?.progress?.paused) {
    catalog = { status: "error", onRetry: () => setAttempt((count) => count + 1) };
  } else if (!items || (noItems && index?.progress)) {
    catalog = { status: "loading" };
  } else {
    catalog = { status: "ready", items };
  }

  return {
    props: enabled ? { catalog, selected, onChange: setSelected, onOpen: open } : undefined,
    selected: enabled ? selected : [],
    setSelected,
  };
}
