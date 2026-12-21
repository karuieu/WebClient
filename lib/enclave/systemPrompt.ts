import { API_URL, apiFetch } from "@/lib/core/api";
import { onSessionCleared } from "@/lib/account/session";

let cached: string | null = null;
let session = 0;

// The prompt depends on the token, so the next account in the same tab must fetch its own, also when a
// request from before the sign-out is still on its way.
onSessionCleared(() => {
  cached = null;
  session++;
});

export async function fetchSystemPrompt(): Promise<string> {
  if (cached !== null) return cached;
  const startedIn = session;
  const response = await apiFetch(`${API_URL}/api/ai/system-prompt`);
  if (!response.ok) throw new Error("Could not fetch the system prompt");
  const data = (await response.json()) as { prompt: string };
  if (startedIn === session) cached = data.prompt;
  return data.prompt;
}

export function lacksBasePrompt(messages: ReadonlyArray<{ role: string; content: unknown }>): boolean {
  if (!cached) return false;
  const first = messages[0];
  return !(
    first?.role === "system" &&
    typeof first.content === "string" &&
    first.content.startsWith(cached)
  );
}
