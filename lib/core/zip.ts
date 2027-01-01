const LOCAL_FILE = 0x04034b50;
const CENTRAL_FILE = 0x02014b50;
const END = 0x06054b50;
const END_64 = 0x06064b50;
const END_64_LOCATOR = 0x07064b50;

const END_SIZE = 22;
const MAX_COMMENT = 0xffff;
const ZIP64_FIELD = 0x0001;
// A field that holds this has its real value in a ZIP64 record.
const IN_ZIP64 = 0xffffffff;
const COUNT_IN_ZIP64 = 0xffff;

const STORED = 0;
const DEFLATED = 8;
const UTF8_NAMES = 0x0800;

type Bytes = Uint8Array<ArrayBuffer>;

export type ZipEntry = { name: string; size: number; open: () => Promise<ReadableStream<Bytes>> };

const DAMAGED = "This ZIP file is damaged or incomplete. Download it again.";

async function viewOf(file: Blob, start: number, end: number): Promise<DataView> {
  if (start < 0 || end > file.size) throw new Error(DAMAGED);
  return new DataView(await file.slice(start, end).arrayBuffer());
}

async function centralDirectory(file: Blob): Promise<{ offset: number; size: number }> {
  const tailStart = Math.max(0, file.size - END_SIZE - MAX_COMMENT);
  const tail = await viewOf(file, tailStart, file.size);
  let at = tail.byteLength - END_SIZE;
  while (at >= 0 && tail.getUint32(at, true) !== END) at--;
  if (at < 0) throw new Error(DAMAGED);

  const locator = at - 20;
  if (locator >= 0 && tail.getUint32(locator, true) === END_64_LOCATOR) {
    const start = Number(tail.getBigUint64(locator + 8, true));
    const end = await viewOf(file, start, start + 56);
    if (end.getUint32(0, true) !== END_64) throw new Error(DAMAGED);
    return { size: Number(end.getBigUint64(40, true)), offset: Number(end.getBigUint64(48, true)) };
  }
  return { size: tail.getUint32(at + 12, true), offset: tail.getUint32(at + 16, true) };
}

// The ZIP64 field lists only the values that didn't fit, in this order: size, compressed size, offset.
function wideValues(view: DataView, start: number, end: number, narrow: number[]): number[] {
  let at = start;
  while (at + 4 <= end && view.getUint16(at, true) !== ZIP64_FIELD) at += 4 + view.getUint16(at + 2, true);
  let value = at + 4;
  return narrow.map((number) => {
    if (number !== IN_ZIP64) return number;
    if (value + 8 > end) throw new Error(DAMAGED);
    value += 8;
    return Number(view.getBigUint64(value - 8, true));
  });
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let value = n;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  return value;
});

function addToCrc(crc: number, bytes: Bytes): number {
  let value = ~crc;
  for (let i = 0; i < bytes.length; i++) value = CRC_TABLE[(value ^ bytes[i]) & 0xff] ^ (value >>> 8);
  return ~value >>> 0;
}

function checked(content: ReadableStream<Bytes>, expected: number): ReadableStream<Bytes> {
  let crc = 0;
  return content.pipeThrough(
    new TransformStream<Bytes, Bytes>({
      transform: (bytes, controller) => {
        crc = addToCrc(crc, bytes);
        controller.enqueue(bytes);
      },
      flush: () => {
        if (crc !== expected) throw new Error(DAMAGED);
      },
    }),
  );
}

type Place = { method: number; crc: number; packed: number; offset: number };

async function openEntry(file: Blob, { method, crc, packed, offset }: Place): Promise<ReadableStream<Bytes>> {
  const header = await viewOf(file, offset, offset + 30);
  if (header.getUint32(0, true) !== LOCAL_FILE) throw new Error(DAMAGED);
  const start = offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
  const data = file.slice(start, start + packed).stream();
  if (method === STORED) return checked(data, crc);
  if (method !== DEFLATED) throw new Error("This ZIP file uses a compression that can't be read here.");
  return checked(data.pipeThrough(new DecompressionStream("deflate-raw")), crc);
}

/** Lists a ZIP without loading it, so an archive full of photos costs no memory. */
export async function readZip(file: Blob): Promise<ZipEntry[]> {
  const directory = await centralDirectory(file);
  const view = await viewOf(file, directory.offset, directory.offset + directory.size);
  const entries: ZipEntry[] = [];
  let at = 0;
  while (at + 46 <= view.byteLength && view.getUint32(at, true) === CENTRAL_FILE) {
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const nameEnd = at + 46 + view.getUint16(at + 28, true);
    const extraEnd = nameEnd + view.getUint16(at + 30, true);
    const next = extraEnd + view.getUint16(at + 32, true);
    if (next > view.byteLength) throw new Error(DAMAGED);
    const [unpacked, packed, offset] = wideValues(view, nameEnd, extraEnd, [
      view.getUint32(at + 24, true),
      view.getUint32(at + 20, true),
      view.getUint32(at + 42, true),
    ]);
    entries.push({
      name: new TextDecoder().decode(new Uint8Array(view.buffer, at + 46, nameEnd - at - 46)),
      size: unpacked,
      open: () => openEntry(file, { method, crc, packed, offset }),
    });
    at = next;
  }
  return entries;
}

async function crc32(content: Blob): Promise<number> {
  let crc = 0;
  const reader = content.stream().getReader();
  for (let read = await reader.read(); !read.done; read = await reader.read()) crc = addToCrc(crc, read.value);
  return crc;
}

function dosDateTime(date: Date): number {
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  return ((day << 16) | time) >>> 0;
}

type Field = [size: 2 | 4 | 8, value: number];

function record(fields: Field[]): Bytes {
  const view = new DataView(new ArrayBuffer(fields.reduce((sum, [size]) => sum + size, 0)));
  let at = 0;
  for (const [size, value] of fields) {
    if (size === 2) view.setUint16(at, value, true);
    else if (size === 4) view.setUint32(at, value, true);
    else view.setBigUint64(at, BigInt(value), true);
    at += size;
  }
  return new Uint8Array(view.buffer);
}

export type ZipWriter = { add: (name: string, content: Blob) => Promise<void>; finish: () => Blob };

/** Photos are compressed already, so they go in as they are. */
export function zipWriter(): ZipWriter {
  const modified = dosDateTime(new Date());
  const body: BlobPart[] = [];
  const directory: Bytes[] = [];
  let count = 0;
  let offset = 0;

  return {
    add: async (name, content) => {
      const stored = content.type.startsWith("image/");
      const packed = stored
        ? content
        : await new Response(content.stream().pipeThrough(new CompressionStream("deflate-raw"))).blob();
      const encodedName = new TextEncoder().encode(name);
      const about: Field[] = [
        [2, UTF8_NAMES],
        [2, stored ? STORED : DEFLATED],
        [4, modified],
        [4, await crc32(content)],
        [4, packed.size],
        [4, content.size],
        [2, encodedName.length],
      ];
      const header = record([[4, LOCAL_FILE], [2, 20], ...about, [2, 0]]);
      const wideOffset = offset >= IN_ZIP64 ? record([[2, ZIP64_FIELD], [2, 8], [8, offset]]) : new Uint8Array(0);
      directory.push(
        record([
          [4, CENTRAL_FILE],
          [2, 45],
          [2, 45],
          ...about,
          [2, wideOffset.length],
          [2, 0],
          [2, 0],
          [2, 0],
          [4, 0],
          [4, Math.min(offset, IN_ZIP64)],
        ]),
        encodedName,
        wideOffset,
      );
      body.push(header, encodedName, packed);
      offset += header.length + encodedName.length + packed.size;
      count++;
    },
    finish: () => {
      const size = directory.reduce((sum, part) => sum + part.length, 0);
      const end64 = offset + size;
      const wide = offset >= IN_ZIP64 || count >= COUNT_IN_ZIP64
        ? record([
          [4, END_64], [8, 44], [2, 45], [2, 45], [4, 0], [4, 0], [8, count], [8, count], [8, size], [8, offset],
          [4, END_64_LOCATOR], [4, 0], [8, end64], [4, 1],
        ])
        : new Uint8Array(0);
      const shownCount = Math.min(count, COUNT_IN_ZIP64);
      const end = record([
        [4, END], [2, 0], [2, 0], [2, shownCount], [2, shownCount], [4, size], [4, Math.min(offset, IN_ZIP64)], [2, 0],
      ]);
      return new Blob([...body, ...directory, wide, end], { type: "application/zip" });
    },
  };
}
