import type { Link, Nodes } from "mdast";

export interface Source {
  title: string;
  url: string;
}

const addressOf = (url: string): string => (URL.canParse(url) ? new URL(url).href : url);

function isListEntry(node: Nodes, parent: Nodes | undefined): boolean {
  return node.type === "paragraph" && parent?.type === "listItem" && node.children.length === 1;
}

/** Marks links that cite a page the answer used, so a made-up address never looks like a source. */
export function remarkSourceLinks(sources: Source[]): (node: Nodes) => void {
  const titles = new Map(sources.map(({ title, url }) => [addressOf(url), title]));

  const mark = (link: Link): void => {
    const title = titles.get(addressOf(link.url));
    if (title !== undefined) link.data = { ...link.data, hProperties: { dataSource: title } };
  };
  const visit = (node: Nodes, parent?: Nodes): void => {
    if (node.type === "link") mark(node);
    else if ("children" in node && !isListEntry(node, parent)) node.children.forEach((child) => visit(child, node));
  };
  return (root) => visit(root);
}
