export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/i.test(hex)) throw new Error("Not a hex string");
  return Uint8Array.from({ length: hex.length / 2 }, (_, i) => {
    return parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  });
}
