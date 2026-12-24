const UPGRADE_INTENT = "upgrade";
const MAX_INTENT = "upgrade-max";
const CLI_INTENT = "cli-authorize";
const DESKTOP_INTENT = "desktop-authorize";

export const LOGIN_FOR_UPGRADE_PATH = `/login?next=${UPGRADE_INTENT}`;
export const LOGIN_FOR_MAX_PATH = `/login?next=${MAX_INTENT}`;
export const LOGIN_FOR_CLI_PATH = `/login?next=${CLI_INTENT}`;
export const LOGIN_FOR_DESKTOP_PATH = `/login?next=${DESKTOP_INTENT}`;
export const MAX_UPGRADE_PATH = "/upgrade?plan=max";
export const CLI_AUTHORIZE_PATH = "/cli/authorize";
export const DESKTOP_AUTHORIZE_PATH = "/desktop/authorize";

export function asksForMax(params: URLSearchParams): boolean {
  return params.get("plan") === "max";
}

// The values are fixed, never a path from the URL, so the query can't redirect anywhere else.
export function afterLoginPath(search: string): string {
  const next = new URLSearchParams(search).get("next");
  if (next === CLI_INTENT) return CLI_AUTHORIZE_PATH;
  if (next === DESKTOP_INTENT) return DESKTOP_AUTHORIZE_PATH;
  if (next === MAX_INTENT) return MAX_UPGRADE_PATH;
  return next === UPGRADE_INTENT ? "/upgrade" : "/new";
}
