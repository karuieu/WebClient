import { base64ToUint8Array, bytesToBase64 } from "@/lib/account/crypto";
import type { Bytes } from "@/lib/code/python";
import { isFields } from "@/lib/core/json";
import { formatBytes } from "@/lib/ui/formatBytes";

// A file only code can read whole: the model gets `about`, which names the columns and shows the first rows. `data`
// is a data: URL of the gzipped file.
export interface DataFile {
  name: string;
  size: number;
  about: string;
  data: string;
}

export type StoredDataFile = Omit<DataFile, "data"> & { id: string };

export type MessageDataFile = DataFile | StoredDataFile;

export const DATA_FILE_MIME = "application/gzip";

async function throughStream(bytes: Bytes, stream: CompressionStream | DecompressionStream): Promise<Bytes> {
  const { body } = new Response(bytes);
  return new Uint8Array(await new Response(body?.pipeThrough(stream)).arrayBuffer());
}

export async function packData(bytes: Bytes): Promise<string> {
  const packed = await throughStream(bytes, new CompressionStream("gzip"));
  return `data:${DATA_FILE_MIME};base64,${bytesToBase64(packed)}`;
}

export function unpackData(data: string): Promise<Bytes> {
  return throughStream(base64ToUint8Array(data.slice(data.indexOf(",") + 1)), new DecompressionStream("gzip"));
}

export function parseDataFiles(value: unknown): MessageDataFile[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((file: unknown): MessageDataFile[] => {
    if (!isFields(file)) return [];
    const { id, name, size, about, data } = file;
    if (typeof name !== "string" || typeof size !== "number" || typeof about !== "string") return [];
    if (typeof data === "string") return [{ name, size, about, data }];
    return typeof id === "string" ? [{ id, name, size, about }] : [];
  });
}

export function dataFileForAI({ name, size, about }: MessageDataFile): string {
  // A column name that closes the tag itself could pass off the rest as our text.
  const body = about.replace(/<\/attached_data_file/gi, "</ attached_data_file");
  return `<attached_data_file name=${JSON.stringify(name)} size="${formatBytes(size)}">\nOnly this description is here. The whole file can be read only by code, with run_code.\n${body}\n</attached_data_file>`;
}
