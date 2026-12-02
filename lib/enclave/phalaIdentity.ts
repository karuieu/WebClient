import { fromHex, toHex } from "@/lib/enclave/hex";

// Genuine TDX hardware alone doesn't make a gateway Phala's: anyone can rent it. The boot measurements show the
// guest runs an unmodified dstack, dstack records which app it started and which KMS gave it keys, and Phala's KMS
// gives this app's keys only to composes Phala allowed for it.

// MRTD, then RTMR0 to RTMR2, of each accepted system. RTMR0 also depends on the machine's size, so a resized gateway
// has a new one. Computed with dstack-mr from the published image and equal to Phala's gateway release notes.
const BOOT_MEASUREMENTS = [
  // dstack-0.5.15, 16 vCPU and 32 GiB, reviewed 2026-12-02:
  // https://download.dstack.org/os-images/mr_4597735f1a38ad8ec9f781356b88737fc052062deb7c9aaa4be89bf1b35643ca.tar.gz
  "20038376b145055508e1a8538a864857e8180f989ea8aac4954d432c494872aa48e6946b381fe6bb28d8b9e703ed65d3" +
  "d6118f0eeb30e9d9178d2b9106dddd002d979b6fa79bdec415051afae2021384c29a32d2f6454fa369617598378ffb5e" +
  "786417fa26b5d90d1289025506055e511ff09fd608f4727bb3cf159279a52af23117b6248024d0b186aceabebf6f86ec" +
  "255b32bf5ea23ac7f1d2b94926a500abb532d6f640d26dd5c07eff7011bac2f271420a433a4c0041cad889009296ffae",
];

const GATEWAY_APP_ID = "89c51ab856bee41efe78c40309a4deb277a02a0f";
const PHALA_KMS = JSON.stringify({
  name: "kms",
  id: "3059301306072a8648ce3d020106082a8648ce3d030107034200048bf84f52911056474c207cb50b4e8010d984f8975ea57b8f0c8b17502181c283e93a68a9864ad19f629508cc699f125be3871ec2e26ab0597e5bca4e29b7425f",
});

// Hex offsets in a version 4 TDX quote.
const TDX_V4_HEADER = /^0400[0-9a-f]{4}81000000/;
const MRTD = [184 * 2, 232 * 2] as const;
const RTMR0_TO_2 = [376 * 2, 520 * 2] as const;

const RUNTIME_EVENT_TYPE = 0x08000001;
const RUNTIME_EVENT_PREFIX = Uint8Array.of(0x01, 0x00, 0x00, 0x08);

const encoder = new TextEncoder();

export interface GatewayEvidence {
  quote?: unknown;
  event_log?: unknown;
  app_compose?: unknown;
}

function bootMeasurements(quote: string): string | null {
  const hex = quote.toLowerCase();
  return TDX_V4_HEADER.test(hex) ? hex.slice(...MRTD) + hex.slice(...RTMR0_TO_2) : null;
}

export function enclaveMeasurement(quote: string): string {
  return quote.toLowerCase().slice(...MRTD);
}

async function runtimeEventDigest(name: string, payload: Uint8Array): Promise<string> {
  const label = encoder.encode(`:${name}:`);
  const input = new Uint8Array([...RUNTIME_EVENT_PREFIX, ...label, ...payload]);
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-384", input)));
}

// The events dstack measured before it started the app, null if any of them is forged. The quote covers only the
// digests, so a name and payload count only if they hash to theirs. After system-ready the app can add its own events.
async function bootEvents(eventLog: string): Promise<{ name: string; payload: string }[] | null> {
  const events: { name: string; payload: string }[] = [];
  for (const entry of JSON.parse(eventLog) as Record<string, unknown>[]) {
    if (entry.imr !== 3) continue;
    const { event: name, event_payload: payload, digest } = entry;
    if (entry.event_type !== RUNTIME_EVENT_TYPE || typeof name !== "string" || typeof payload !== "string") return null;
    if (await runtimeEventDigest(name, fromHex(payload)) !== digest) return null;
    if (name === "system-ready") return events;
    events.push({ name, payload: payload.toLowerCase() });
  }
  return null;
}

// Call only after the quote verified and its RTMR3 matched the digests in the event log (id-1 and id-4).
export async function isPhalaGateway({ quote, event_log: eventLog, app_compose: appCompose }: GatewayEvidence): Promise<boolean> {
  if (typeof quote !== "string" || typeof eventLog !== "string" || typeof appCompose !== "string") return false;
  const booted = bootMeasurements(quote);
  if (booted === null || !BOOT_MEASUREMENTS.includes(booted)) return false;
  try {
    const events = await bootEvents(eventLog);
    if (!events) return false;
    const measuredOnce = (name: string, payload: string): boolean => {
      const found = events.filter((event) => event.name === name);
      return found.length === 1 && found[0].payload === payload;
    };
    const composeHash = toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(appCompose))));
    return measuredOnce("app-id", GATEWAY_APP_ID)
      && measuredOnce("key-provider", toHex(encoder.encode(PHALA_KMS)))
      && measuredOnce("compose-hash", composeHash);
  } catch {
    return false;
  }
}
