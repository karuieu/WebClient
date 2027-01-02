import { API_URL, apiFetch } from "@/lib/core/api";
import { onSessionCleared } from "@/lib/account/session";

let cached: string | null = null;
let session = 0;
let drawsFormulas = false;

// The prompt depends on the token: the next account in the tab must fetch its own, even if a request from
// before sign-out is still pending.
onSessionCleared(() => {
  cached = null;
  session++;
});

/** Only for a client that draws formulas: the prompt then lets the model write LaTeX. */
export function allowFormulas(): void {
  drawsFormulas = true;
}

export async function fetchSystemPrompt(): Promise<string> {
  if (cached !== null) return cached;
  const startedIn = session;
  const response = await apiFetch(`${API_URL}/api/ai/system-prompt${drawsFormulas ? "?formulas=latex" : ""}`);
  if (!response.ok) throw new Error("Could not fetch the system prompt");
  const data = (await response.json()) as { prompt: string };
  if (startedIn === session) cached = data.prompt;
  return data.prompt;
}
