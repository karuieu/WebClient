import type { ComposerCodeBlock } from "@/lib/ui/composerCode";
import { type WebLink, webLinks } from "@/lib/ui/webLinks";

export function composerLinks(text: string, blocks: ComposerCodeBlock[], tokenAts: number[] = []): WebLink[] {
  const links: WebLink[] = [];
  let blockIndex = 0;
  for (const link of webLinks(text)) {
    while (blocks[blockIndex]?.end <= link.start) blockIndex++;
    if (blocks[blockIndex]?.start < link.end || tokenAts.some((at) => at > link.start && at < link.end)) {
      continue;
    }
    links.push(link);
  }
  return links;
}
