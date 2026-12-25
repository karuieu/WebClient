import { accountSettingKey } from "@/lib/account/session";

export type ToolApprovalRequest = {
  connector: string;
  tool: string;
  description?: string;
  args: Record<string, unknown>;
  /** Set when the question is about opening this web page. */
  page?: string;
};

type Handler = (request: ToolApprovalRequest, signal?: AbortSignal) => Promise<boolean>;

let handler: Handler | null = null;

export function setToolApprovalHandler(next: Handler | null): void {
  handler = next;
}

export async function requestToolApproval(
  request: ToolApprovalRequest,
  signal?: AbortSignal,
): Promise<boolean> {
  if (!handler || signal?.aborted) return false;
  const stopped = new Promise<boolean>((resolve) => {
    signal?.addEventListener("abort", () => resolve(false), { once: true });
  });
  return Promise.race([handler(request, signal), stopped]);
}

const SUMMARY_MAX_CHARS = 160;

export function toolSummary(description: string): string {
  const opening = description.trim().split(/\n|\s#+\s/)[0];
  const sentence = /^.*?[.!?](?=\s+[^a-z]|$)/.exec(opening)?.[0] ?? opening;
  return sentence.length > SUMMARY_MAX_CHARS
    ? `${sentence.slice(0, SUMMARY_MAX_CHARS - 1).trimEnd()}…`
    : sentence;
}

// When connector tools wait for approval. 'untrusted' (default) asks for data-changing tools always, and for
// read-only ones once untrusted content is in the context: a read-only fetch with a URL can still send data
// out.
export type ToolApprovalMode = "untrusted" | "always";

const MODE_KEY = "karui_tool_approval";

export function getToolApprovalMode(): ToolApprovalMode {
  try {
    return window.localStorage.getItem(accountSettingKey(MODE_KEY)) === "always" ? "always" : "untrusted";
  } catch {
    return "untrusted";
  }
}

export function setToolApprovalMode(mode: ToolApprovalMode): void {
  try {
    window.localStorage.setItem(accountSettingKey(MODE_KEY), mode);
  } catch {
  }
}
