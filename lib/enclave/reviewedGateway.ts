export const REVIEWED_GATEWAY_RELEASES: readonly string[] = [
  // sha256 of the app_composes of the Phala gateway releases whose code and setup we reviewed. A compose names the commit
  // the gateway is built from, so every release has its own hash, and until a release is listed the app asks before
  // sending. Phala announces a release before it rolls out, so the next one can be listed beside the running one:
  // https://github.com/Dstack-TEE/private-ai-gateway/releases
  "13af36ec0cfa0862bed46d765e7a0a9e2a77e18e91f084922677b250cb146641", // gateway-stable-2026-12-19
  "9eb88e1681f6e177beb1fb61835f5d1bc4511970f5450798902df42082e057c6", // gateway-stable-2026-12-24
];
