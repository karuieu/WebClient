export const REVIEWED_GATEWAY_RELEASES: readonly string[] = [
  // sha256 of the app_composes of the Phala gateway releases whose code and setup we reviewed. A release not
  // listed makes the app ask before sending; Phala announces releases before rollout:
  // https://github.com/Dstack-TEE/private-ai-gateway/releases
  "13af36ec0cfa0862bed46d765e7a0a9e2a77e18e91f084922677b250cb146641", // gateway-stable-2026-12-19
  "9eb88e1681f6e177beb1fb61835f5d1bc4511970f5450798902df42082e057c6", // gateway-stable-2026-12-24
];
