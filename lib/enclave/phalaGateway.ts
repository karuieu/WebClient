import { API_URL, apiFetch } from "@/lib/core/api";
import { HttpError } from "@/lib/core/errors";
import { toHex } from "@/lib/enclave/hex";
import { REVIEWED_GATEWAY_RELEASES } from "@/lib/enclave/reviewedGateway";

const GATEWAY_REPO = "https://github.com/Dstack-TEE/private-ai-gateway";
const COMMIT_VALUE = /PRIVATE_AI_GATEWAY_REPO_COMMIT=([0-9a-f]{40})/g;

const NOT_PUBLIC =
  "Phala's gateway is running code that isn't in its public repository, so nothing was sent.";

// Only Phala's commits are remembered; main isn't rewritten and releases are immutable, so the answer holds.
const phalasCommits = new Set<string>();

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return toHex(new Uint8Array(digest));
}

// GitHub also serves fork commits under the parent repo's URL, so the commit must be on main or tagged as a gateway
// release, not merely fetchable. The app's CSP keeps the browser off GitHub, so our API asks.
async function isPhalasCommit(commit: string): Promise<boolean> {
  if (phalasCommits.has(commit)) return true;
  const response = await apiFetch(`${API_URL}/api/phala-gateway/commits/${commit}`);
  if (!response.ok) throw new HttpError("Couldn't check Phala's gateway release. Try again in a moment.", response.status);
  const found = (await response.json()) as { on_main?: unknown; released?: unknown };
  const isPhalas = found.on_main === true || found.released === true;
  if (isPhalas) phalasCommits.add(commit);
  return isPhalas;
}

export interface GatewayRelease {
  commit: string;
  composeHash: string;
  reviewed: boolean;
}

let reviewedSinceBuild: ((composeHash: string) => Promise<boolean>) | null = null;

// The list of an installed app is as old as its build, so such an app also looks at the current one.
export function setLaterReviews(check: (composeHash: string) => Promise<boolean>): void {
  reviewedSinceBuild = check;
}

// Takes the app_compose whose measurement the attestation already verified. A release that wasn't reviewed is
// for the user to decide about; one that doesn't name a commit Phala published is refused outright.
export async function gatewayRelease(appCompose: string | undefined): Promise<GatewayRelease> {
  const commits = [...(appCompose ?? "").matchAll(COMMIT_VALUE)];
  if (!appCompose || commits.length !== 1) throw new Error(NOT_PUBLIC);
  const commit = commits[0][1];
  const composeHash = await sha256Hex(appCompose);
  const reviewed = REVIEWED_GATEWAY_RELEASES.includes(composeHash) || (await reviewedSinceBuild?.(composeHash)) === true;
  if (!reviewed && !(await isPhalasCommit(commit))) throw new Error(NOT_PUBLIC);
  return { commit, composeHash, reviewed };
}

export function releaseNotesUrl(composeHash: string): string {
  return `${GATEWAY_REPO}/releases?q=${composeHash}&expanded=true`;
}

export function commitUrl(commit: string): string {
  return `${GATEWAY_REPO}/commit/${commit}`;
}
