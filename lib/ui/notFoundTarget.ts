export type NotFoundKind = "chat" | "project" | "page";

const CHAT = /^\/(?:chat|projects\/[^/]+)\/([^/]+)\/?$/;
const PROJECT = /^\/projects\/([^/]+)\/?$/;

export function notFoundTarget(pathname: string): { kind: NotFoundKind; value: string } {
  const chat = CHAT.exec(pathname)?.[1];
  if (chat) return { kind: "chat", value: chat };
  const project = PROJECT.exec(pathname)?.[1];
  if (project) return { kind: "project", value: project };
  return { kind: "page", value: pathname };
}
