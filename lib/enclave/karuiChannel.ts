import { KEM_MLKEM768_X25519 } from "@panva/hpke-noble";
import {
  AEAD_AES_256_GCM,
  CipherSuite,
  KDF_HKDF_SHA256,
  KEM_DHKEM_X25519_HKDF_SHA256,
} from "hpke";
import { base64ToUint8Array, bytesToBase64 } from "@/lib/account/crypto";

// Nothing on the way, our own server included, can read the request or the reply. The enclave's side is
// internal/channel in its repo, and both test the same fixed vectors.

const HYBRID = {
  suite: new CipherSuite(KEM_MLKEM768_X25519, KDF_HKDF_SHA256, AEAD_AES_256_GCM),
  info: "karui-enclave-channel-v2",
};
// The enclave builds in X25519_MEASUREMENTS know only this one.
const X25519 = {
  suite: new CipherSuite(KEM_DHKEM_X25519_HKDF_SHA256, KDF_HKDF_SHA256, AEAD_AES_256_GCM),
  info: "karui-enclave-channel-v1",
};
const X25519_KEY_SIZE = 32;
const REPLY_KEY_SIZE = 32;

export type SealedRequest = { encapsulation: string; ciphertext: string };
export type SealedReply = { nonce: string; ciphertext: string };
export type ReplyKey = { key: CryptoKey; encapsulation: Uint8Array };

export async function seal(
  enclaveKey: Uint8Array,
  plaintext: Uint8Array,
): Promise<{ request: SealedRequest; replyKey: ReplyKey }> {
  const { suite, info } = enclaveKey.length === X25519_KEY_SIZE ? X25519 : HYBRID;
  const encoder = new TextEncoder();
  const recipient = await suite.DeserializePublicKey(enclaveKey);
  const { encapsulatedSecret, ctx } = await suite.SetupSender(recipient, { info: encoder.encode(info) });
  const ciphertext = await ctx.Seal(plaintext);
  const replySecret = await ctx.Export(encoder.encode(`${info} reply`), REPLY_KEY_SIZE);
  return {
    request: {
      encapsulation: bytesToBase64(encapsulatedSecret),
      ciphertext: bytesToBase64(ciphertext),
    },
    replyKey: {
      key: await crypto.subtle.importKey("raw", replySecret as BufferSource, "AES-GCM", false, ["decrypt"]),
      encapsulation: encapsulatedSecret,
    },
  };
}

// The reply is bound to its request: it opens only with that request's key and encapsulation.
export async function openReply(replyKey: ReplyKey, reply: SealedReply): Promise<Uint8Array> {
  const plaintext = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: base64ToUint8Array(reply.nonce),
      additionalData: replyKey.encapsulation as BufferSource,
    },
    replyKey.key,
    base64ToUint8Array(reply.ciphertext),
  );
  return new Uint8Array(plaintext);
}
