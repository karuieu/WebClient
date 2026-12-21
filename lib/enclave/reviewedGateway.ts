export const REVIEWED_GATEWAY_RELEASES: readonly string[] = [
  // sha256 of the app_composes of the Phala gateway releases whose code and setup we reviewed. A release not
  // listed makes the app ask before sending; Phala announces releases before rollout:
  // https://github.com/Dstack-TEE/private-ai-gateway/releases
  "86024c7ab23ad594a0dd03dbb89868e028b048f6819f6863c03c7f15acefacc1", // gateway-stable-2026-12-07
  "13af36ec0cfa0862bed46d765e7a0a9e2a77e18e91f084922677b250cb146641", // gateway-stable-2026-12-19
];
