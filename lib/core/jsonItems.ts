const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const OPEN_ARRAY = 0x5b;
const CLOSE_ARRAY = 0x5d;
const OPEN_OBJECT = 0x7b;
const CLOSE_OBJECT = 0x7d;

// Far above any real item, and below what a JavaScript string can hold.
const MAX_ITEM_BYTES = 256 * 1024 * 1024;

/**
 * The objects of a top-level JSON array, one text at a time, so a file larger than a string can be still opens. An item
 * that is cut off or too large comes as null. A file that isn't an array has no items.
 */
export async function* jsonItems(
  json: ReadableStream<Uint8Array>,
  onRead: (bytes: number) => void,
): AsyncGenerator<string | null> {
  const reader = json.getReader();
  let depth = 0;
  let closed = false;
  let inString = false;
  let escaped = false;
  let size = 0;
  let parts: string[] = [];
  let decoder = new TextDecoder();
  const take = (bytes: Uint8Array): void => {
    size += bytes.length;
    if (size > MAX_ITEM_BYTES) parts = [];
    else parts.push(decoder.decode(bytes, { stream: true }));
  };

  const next = (): ReturnType<typeof reader.read> =>
    reader.read().catch((cause: unknown) => {
      throw new Error("This file is damaged or incomplete. Download it again.", { cause });
    });

  try {
    for (let read = await next(); !read.done; read = await next()) {
      const chunk = read.value;
      let itemStart = 0;
      onRead(chunk.length);
      // Reading goes on after the array closes, because a ZIP shows that it is damaged only at its end.
      for (let i = 0; i < chunk.length && !closed; i++) {
        const byte = chunk[i];
        if (inString) {
          if (escaped) escaped = false;
          else if (byte === BACKSLASH) escaped = true;
          else if (byte === QUOTE) inString = false;
        } else if (byte === QUOTE) {
          inString = true;
        } else if (byte === OPEN_OBJECT || byte === OPEN_ARRAY) {
          if (depth === 0 && byte !== OPEN_ARRAY) return;
          if (depth === 1) itemStart = i;
          depth++;
        } else if (byte === CLOSE_OBJECT || byte === CLOSE_ARRAY) {
          depth--;
          closed = depth === 0;
          if (depth !== 1) continue;
          take(chunk.subarray(itemStart, i + 1));
          yield size > MAX_ITEM_BYTES ? null : parts.join("");
          size = 0;
          parts = [];
          decoder = new TextDecoder();
        }
      }
      if (depth > 1) take(chunk.subarray(itemStart));
    }
    if (depth > 1) yield null;
  } finally {
    await reader.cancel().catch(() => {});
  }
}
