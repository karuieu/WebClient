export const REVIEWED_GATEWAY_RELEASES: readonly string[] = [
  // sha256 of the app_composes of the Phala gateway releases whose code and setup we reviewed. A compose names the commit
  // the gateway is built from, so every release has its own hash, and until a release is listed the app asks before
  // sending. Phala announces a release before it rolls out, so the next one can be listed beside the running one:
  // https://github.com/Dstack-TEE/private-ai-gateway/releases
  "86024c7ab23ad594a0dd03dbb89868e028b048f6819f6863c03c7f15acefacc1", // gateway-stable-2026-12-07
  "13af36ec0cfa0862bed46d765e7a0a9e2a77e18e91f084922677b250cb146641", // gateway-stable-2026-12-19
];
