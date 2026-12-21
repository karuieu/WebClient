import { fromHex, toHex } from "@/lib/enclave/hex";

// Genuine TDX hardware alone doesn't make a gateway Phala's: anyone can rent it. The boot measurements show
// the guest runs an unmodified dstack, dstack records which app it started and which KMS gave it keys, and
// Phala's KMS gives this app's keys only to composes Phala allowed for it.

interface GatewayApp {
  // MRTD, then RTMR0 to RTMR2. RTMR0 also depends on the machine's size, so a resized gateway has a new one.
  boot: string;
  appId: string;
  // The KMS's CA public key, as dstack names it in the key-provider event.
  kms: string;
}

// Phala moves the gateway to a new app when it changes KMS, so each app comes with its own system and KMS. Phala
// announces the move, and both apps stay listed until it is done.
const GATEWAY_APPS: GatewayApp[] = [
  {
    // dstack-0.5.15, 16 vCPU and 32 GiB, on the Base KMS. Computed with dstack-mr from the published image, reviewed
    // 2026-12-02: https://download.dstack.org/os-images/mr_4597735f1a38ad8ec9f781356b88737fc052062deb7c9aaa4be89bf1b35643ca.tar.gz
    boot:
      "20038376b145055508e1a8538a864857e8180f989ea8aac4954d432c494872aa48e6946b381fe6bb28d8b9e703ed65d3" +
      "d6118f0eeb30e9d9178d2b9106dddd002d979b6fa79bdec415051afae2021384c29a32d2f6454fa369617598378ffb5e" +
      "786417fa26b5d90d1289025506055e511ff09fd608f4727bb3cf159279a52af23117b6248024d0b186aceabebf6f86ec" +
      "255b32bf5ea23ac7f1d2b94926a500abb532d6f640d26dd5c07eff7011bac2f271420a433a4c0041cad889009296ffae",
    appId: "89c51ab856bee41efe78c40309a4deb277a02a0f",
    kms: "3059301306072a8648ce3d020106082a8648ce3d030107034200048bf84f52911056474c207cb50b4e8010d984f8975ea57b8f0c8b17502181c283e93a68a9864ad19f629508cc699f125be3871ec2e26ab0597e5bca4e29b7425f",
  },
  {
    // dstack-0.6.7, 16 vCPU and 32 GiB, on the Ethereum KMS, from Phala's signed measurements for
    // gateway-stable-2026-12-19. A verified quote of the Rapid gateway on the same image, captured 2026-12-17, has
    // the same values.
    boot:
      "2a674327c50218dba880066b349b8d559d749ed68dce33fd651c184a877d084b07a9e583767a7ad5da13ed91deec2b70" +
      "d6118f0eeb30e9d9178d2b9106dddd002d979b6fa79bdec415051afae2021384c29a32d2f6454fa369617598378ffb5e" +
      "21d36d7a206505748362d8d6621add7d1ffd286f9f0621a9186f78f4cf83d7534453349f8ba88e4855e43c083628c33a" +
      "d234c5ee806a40c0290470f72eba805ef56d002a03b671b663370d9567a4fde7e0e9b16860a12bf4c5bbafa75f5a85a6",
    appId: "6d86f66284694c6aa0db98edcf538248aeb3f10f",
    kms: "3059301306072a8648ce3d020106082a8648ce3d03010703420004ea1c6e8bc884ba04d64ca8ffe6ceb7d9e23d8e85fb261f31e31dd60bde7a28181ce327c6989d3263a2ca9abbe81dfa218dd7027df22eab479176396b0f4c637e",
  },
];

const TDX_V4_HEADER = /^0400[0-9a-f]{4}81000000/;
const MRTD = [184 * 2, 232 * 2] as const;
const RTMR0_TO_2 = [376 * 2, 520 * 2] as const;

const RUNTIME_EVENT_TYPE = 0x08000001;
const RUNTIME_EVENT_PREFIX = Uint8Array.of(0x01, 0x00, 0x00, 0x08);

const encoder = new TextEncoder();

interface GatewayEvidence {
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

// The events dstack measured before it started the app, null if any of them is forged. The quote covers only
// the digests, so a name and payload count only if they hash to theirs; after system-ready the app can add
// its own events.
async function bootEvents(eventLog: string): Promise<{ name: string; payload: string }[] | null> {
  const events: { name: string; payload: string }[] = [];
  for (const entry of JSON.parse(eventLog) as Record<string, unknown>[]) {
    if (entry.imr !== 3) continue;
    const { event: name, event_payload: payload, digest } = entry;
    if (entry.event_type !== RUNTIME_EVENT_TYPE || typeof name !== "string" || typeof payload !== "string") {
      return null;
    }
    if ((await runtimeEventDigest(name, fromHex(payload))) !== digest) return null;
    if (name === "system-ready") return events;
    events.push({ name, payload: payload.toLowerCase() });
  }
  return null;
}

// Call only after the quote verified and its RTMR3 matched the digests in the event log (id-1 and id-4).
export async function isPhalaGateway({
  quote,
  event_log: eventLog,
  app_compose: appCompose,
}: GatewayEvidence): Promise<boolean> {
  if (typeof quote !== "string" || typeof eventLog !== "string" || typeof appCompose !== "string") {
    return false;
  }
  const booted = bootMeasurements(quote);
  const app = GATEWAY_APPS.find((candidate) => candidate.boot === booted);
  if (!app) return false;
  try {
    const events = await bootEvents(eventLog);
    if (!events) return false;

    const measuredOnce = (name: string, payload: string): boolean => {
      const found = events.filter((event) => event.name === name);
      return found.length === 1 && found[0].payload === payload;
    };
    const composeHash = toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(appCompose))));
    const keyProvider = JSON.stringify({ name: "kms", id: app.kms });
    return measuredOnce("app-id", app.appId)
      && measuredOnce("key-provider", toHex(encoder.encode(keyProvider)))
      && measuredOnce("compose-hash", composeHash);
  } catch {
    return false;
  }
}
