import { apiJSON } from "@/lib/core/api";
import { statusOf, throwIfStopped } from "@/lib/core/errors";

// The server gives an account 300 requests at once and one more each second. The rest stays for the open chats.
const AT_FULL_SPEED = 150;
const PAUSE_MS = 1_100;
const REFUSED_PAUSE_MS = 10_000;

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const end = (): void => {
      clearTimeout(timer);
      signal.removeEventListener("abort", end);
      resolve();
    };
    const timer = setTimeout(end, ms);
    signal.addEventListener("abort", end);
  });
}

/** `apiJSON` for a long job: many requests in a row slow down, and one over the limit waits instead of failing. */
export function patientJSON(signal: AbortSignal): typeof apiJSON {
  let left = AT_FULL_SPEED;
  return async <T>(endpoint: string, options?: RequestInit): Promise<T> => {
    if (left-- <= 0) await pause(PAUSE_MS, signal);
    for (;;) {
      throwIfStopped(signal);
      try {
        return await apiJSON<T>(endpoint, options);
      } catch (error) {
        if (statusOf(error) !== 429) throw error;
        left = 0;
        await pause(REFUSED_PAUSE_MS, signal);
      }
    }
  };
}
