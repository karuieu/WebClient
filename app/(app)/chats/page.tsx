"use client";

import { useContext, useMemo, useState } from "react";
import { ChatsView, type ChatsListItem } from "@/components/app/ChatsView";
import { LibraryContext } from "@/components/wired/useLibrary";

const PAGE = 30;

export default function ChatsPage(): React.JSX.Element {
  const { raw, loading, actions } = useContext(LibraryContext);
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(PAGE);

  const items = useMemo(() => {
    const names = new Map(raw.projects.map((p) => [p.id, p.name]));
    return raw.chats.map<ChatsListItem>((chat) => ({
      id: chat.id,
      title: chat.title || "New chat",
      starred: chat.starred,
      projectName: chat.project_id ? (names.get(chat.project_id) ?? null) : null,
      updatedAt: chat.updated_at ?? chat.created_at,
    }));
  }, [raw]);

  const normalizedQuery = query.trim().toLowerCase();
  const matches = normalizedQuery
    ? items.filter((chat) => chat.title.toLowerCase().includes(normalizedQuery))
    : items;

  return (
    <ChatsView
      chats={matches.slice(0, shown)}
      total={items.length}
      loading={loading}
      query={query}
      onQueryChange={(value) => {
        setQuery(value);
        setShown(PAGE);
      }}
      hasMore={matches.length > shown}
      onShowMore={() => setShown((n) => n + PAGE)}
      actions={{
        onStar: (chat) => actions?.onStarChat({ id: chat.id, title: chat.title, starred: chat.starred }),
        onRename: (chat, title) =>
          actions?.onRenameChat({ id: chat.id, title: chat.title, starred: chat.starred }, title),
        onMove: (list) => actions?.onMoveChats(list.map((chat) => chat.id)),
        onDelete: (list) => actions?.onDeleteChats(list.map((chat) => chat.id)),
      }}
    />
  );
}
