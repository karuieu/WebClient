import { API_URL, apiFetch } from "@/lib/core/api";
import { toHex } from "./hex";

// sha256 of the reviewed app_composes of Phala's gateway, with the gateway commit replaced by {commit} and the hash of
// its source by {source}. Both change with every release: the commit is checked against the public repo's main instead,
// and the gateway's launcher refuses a source that doesn't match its hash. Any other change (an image, the launch
// script, routing config) gives a new hash, and until that compose is reviewed and listed the app asks before sending.
// Phala announces a release before it rolls out, so the list holds the running compose and the announced one:
// https://github.com/Dstack-TEE/private-ai-gateway/releases
const REVIEWED_GATEWAY_COMPOSES = [
  "f84f337a18250e80b53d1d1c39f2c33792eceaba0dd113c7cf809d82cd34bbc2", // gateway-stable-2026-12-01
  "8bc633a44cd80237954a006bf15e40c0807ac4a0b2a6f21010d4e2c051b1b3df", // gateway-stable-2026-12-02-2
];

const GATEWAY_REPO = "https://github.com/Dstack-TEE/private-ai-gateway";
const COMMIT_VALUE =/PRIVATE_AI_GATEWAY_REPO_COMMIT=([0-9a-f]{40})/g;
const SOURCE_VALUE = /PRIVATE_AI_GATEWAY_SOURCE_SHA256=[0-9a-f]{64}/g;

const NOT_PUBLIC = "Phala's gateway is running code that isn't in its public repository, so nothing was sent.";

// Only commits found on main are remembered; main isn't rewritten, so the answer holds.
const commitsOnMain = new Set<string>();

async function sha256Hex(text: string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
}

// GitHub also serves fork commits under the parent repo's URL, so the commit must be on main, not merely fetchable.
// The app's CSP keeps the browser off GitHub, so our API asks.
async function isOnMain(commit: string): Promise<boolean> {
  if (commitsOnMain.has(commit)) return true;
  const response = await apiFetch(`${API_URL}/api/phala-gateway/commits/${commit}`);
  if (!response.ok) throw new Error("Couldn't check Phala's gateway release. Try again in a moment.");
  const onMain = ((await response.json()) as { on_main?: unknown }).on_main === true;
  if (onMain) commitsOnMain.add(commit);
  return onMain;
}

export interface GatewayRelease {
  // What the compose names. Only a reviewed compose is known to build and run it.
  commit: string;
  composeHash: string;
  reviewed: boolean;
}

// Takes the app_compose whose measurement the attestation already verified. A release that wasn't reviewed is for the
// user to decide about; one that doesn't name a commit on the public repo's main is refused outright.
export async function gatewayRelease(appCompose: string | undefined): Promise<GatewayRelease> {
  const commits = [...(appCompose ?? "").matchAll(COMMIT_VALUE)];
  if (!appCompose || commits.length !== 1 || !(await isOnMain(commits[0][1]))) throw new Error(NOT_PUBLIC);
  const template = appCompose
    .replace(COMMIT_VALUE, "PRIVATE_AI_GATEWAY_REPO_COMMIT={commit}")
    .replace(SOURCE_VALUE, "PRIVATE_AI_GATEWAY_SOURCE_SHA256={source}");
  return {
    commit: commits[0][1],
    composeHash: await sha256Hex(appCompose),
    reviewed: REVIEWED_GATEWAY_COMPOSES.includes(await sha256Hex(template)),
  };
}

// Phala's notes for each release list its compose hash, so searching for the hash finds the right one.
export function releaseNotesUrl(composeHash: string): string {
  return `${GATEWAY_REPO}/releases?q=${composeHash}&expanded=true`;
}

export function commitUrl(commit: string): string {
  return `${GATEWAY_REPO}/commit/${commit}`;
}
