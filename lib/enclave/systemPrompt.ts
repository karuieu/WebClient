import { API_URL, apiFetch } from "@/lib/core/api";
import { onSessionCleared } from "@/lib/account/session";

let cached: string | null = null;
let session = 0;
let drawsFormulas = false;

// The prompt depends on the token, so the next account in the same tab must fetch its own, also when a
// request from before the sign-out is still on its way.
onSessionCleared(() => {
  cached = null;
  session++;
});

/** Asks for the prompt that allows LaTeX. A client that doesn't call this can't draw formulas and would show raw LaTeX. */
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
