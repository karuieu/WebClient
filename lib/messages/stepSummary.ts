import type { MessageStep } from "@/lib/messages/messageBlocks";

function plural(count: number, singular: string, pluralForm: string): string {
  return count === 1 ? `1 ${singular}` : `${count} ${pluralForm}`;
}

export function summarizeSteps(steps: MessageStep[]): string {
  const parts: string[] = [];
  if (steps.some((step) => step.kind === "thought")) parts.push("Thought");

  const sources = steps.reduce((sum, step) => (step.kind === "search" ? sum + step.sources.length : sum), 0);
  if (steps.some((step) => step.kind === "search")) {
    parts.push(sources ? plural(sources, "source", "sources") : "Searched");
  }

  const pages = steps.filter((step) => step.kind === "page" && step.status === "ok").length;
  if (pages) parts.push(plural(pages, "page", "pages"));

  const unopened = steps.filter((step) => step.kind === "page" && step.status === "error").length;
  if (unopened) parts.push(`${plural(unopened, "page", "pages")} not opened`);

  const images = steps.filter((step) => step.kind === "vision").length;
  if (images) parts.push(plural(images, "image", "images"));

  const memoryReads = steps.reduce(
    (sum, step) => (step.kind === "memoryRead" ? sum + step.files.length : sum),
    0,
  );
  if (memoryReads) parts.push("Memory read");

  const memory = steps.filter((step): step is Extract<MessageStep, { kind: "memory" }> => step.kind === "memory");
  if (memory.some((step) => step.action === "edit")) parts.push("Memory updated");
  else if (memory.length) parts.push("Memory suggestion");

  const tools = steps.filter((step) => step.kind === "tool").length;
  if (tools) parts.push(plural(tools, "tool", "tools"));

  const codeRuns = steps.filter((step) => step.kind === "code");
  if (codeRuns.length) parts.push(codeRuns.at(-1)?.error ? "Code didn't work" : "Ran code");

  const skills = steps.reduce((sum, step) => (step.kind === "skills" ? sum + step.names.length : sum), 0);
  if (skills) parts.push(plural(skills, "skill", "skills"));

  const files = steps.reduce((sum, step) => (step.kind === "files" ? sum + step.paths.length : sum), 0);
  if (files) parts.push(plural(files, "file", "files"));

  const artifacts = steps.reduce(
    (sum, step) => (step.kind === "artifacts" ? sum + step.titles.length : sum),
    0,
  );
  if (artifacts) parts.push(plural(artifacts, "artifact", "artifacts"));

  const kept = steps.filter((step): step is Extract<MessageStep, { kind: "version" }> => step.kind === "version");
  if (kept.some((step) => step.status === "error")) parts.push("Version not kept");
  else if (kept.length) parts.push("Version kept");

  return parts.join(" · ");
}
