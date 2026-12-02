import { onSessionCleared } from "@/lib/account/session";
import { StoppedError } from "@/lib/core/errors";

type Handler = (composeHash: string) => Promise<boolean>;

let handler: Handler | null = null;

// By compose hash, so a yes covers one release only. An open question is here too: calls sent together share it.
const answers = new Map<string, Promise<boolean>>();

onSessionCleared(() => answers.clear());

export function setGatewayConsentHandler(next: Handler | null): void {
  handler = next;
}

/** Asks whether to send through a release of Phala's gateway Karui hasn't reviewed. A no stops the send like Stop does, so the message goes back to the composer. */
export async function confirmUnreviewedGateway(composeHash: string): Promise<void> {
  const answer = answers.get(composeHash) ?? handler?.(composeHash);
  if (!answer) throw new Error("Phala's gateway is running a release Karui hasn't reviewed yet, so nothing was sent.");
  answers.set(composeHash, answer);
  if (await answer) return;
  if (answers.get(composeHash) === answer) answers.delete(composeHash);
  throw new StoppedError();
}
