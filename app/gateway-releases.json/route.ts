import { REVIEWED_GATEWAY_RELEASES } from "@/lib/enclave/reviewedGateway";

export const dynamic = "force-static";

export function GET(): Response {
  return Response.json(REVIEWED_GATEWAY_RELEASES);
}
