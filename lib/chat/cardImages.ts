import { base64ToUint8Array } from "@/lib/account/crypto";
import { enclaveCall } from "@/lib/enclave/karuiEnclave";

/** Card image blob fetched through the enclave; the app's CSP allows no image host. Caller revokes it. */
export async function fetchCardImage(address: string): Promise<string> {
  const image = await enclaveCall<{ content_type: string; data: string }>("image", { url: address });
  return URL.createObjectURL(
    new Blob([new Uint8Array(base64ToUint8Array(image.data))], { type: image.content_type }),
  );
}
