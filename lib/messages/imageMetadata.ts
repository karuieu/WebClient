// Cuts out of an image file what a camera or an editor wrote next to the picture: the place, the date, the device, the
// author, comments, small previews, and whatever follows the picture, such as the video of a motion photo. The picture's
// own data is copied as it is, so the quality stays the same. Only parts known to be needed to show the picture are kept.

function readNumber(file: Uint8Array, at: number, length: number, littleEndian = false): number {
  let value = 0;
  for (let i = 0; i < length; i++) value = value * 256 + (file[littleEndian ? at + length - 1 - i : at + i] ?? NaN);
  return value;
}

function writeNumber(value: number, length: number, littleEndian = false): number[] {
  const bytes = Array.from({ length }, (_, i) => (value >>> (8 * i)) & 0xff);
  return littleEndian ? bytes : bytes.reverse();
}

const textAt = (file: Uint8Array, at: number, length: number): string => String.fromCharCode(...file.subarray(at, at + length));
const bytesOf = (text: string): number[] => Array.from(text, (char) => char.charCodeAt(0));

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const ORIENTATION_TAG = 0x0112;

/** How the camera was held, 1 to 8: the one thing in the Exif block the picture needs, or it would lie on its side. */
function orientationOf(exif: Uint8Array): number {
  const littleEndian = textAt(exif, 0, 2) === "II";
  const directory = readNumber(exif, 4, 4, littleEndian);
  const entries = readNumber(exif, directory, 2, littleEndian);
  for (let i = 0; i < entries; i++) {
    const entry = directory + 2 + 12 * i;
    if (entry >= exif.length) break;
    if (readNumber(exif, entry, 2, littleEndian) !== ORIENTATION_TAG) continue;
    const orientation = readNumber(exif, entry + 8, 2, littleEndian);
    return orientation >= 2 && orientation <= 8 ? orientation : 1;
  }
  return 1;
}

/** An Exif block that holds nothing but the orientation. */
function exifWith(orientation: number): number[] {
  return [
    ...bytesOf("MM"), ...writeNumber(42, 2), ...writeNumber(8, 4),
    ...writeNumber(1, 2), ...writeNumber(ORIENTATION_TAG, 2), ...writeNumber(3, 2), ...writeNumber(1, 4), ...writeNumber(orientation, 2), 0, 0,
    ...writeNumber(0, 4),
  ];
}

const EXIF_HEADER = "Exif\0\0";

function jpegSegmentToKeep(marker: number, segment: Uint8Array): Uint8Array | null {
  const isPicture = marker >= 0xc0 && marker <= 0xdf;
  const isColourProfile = marker === 0xe2 && textAt(segment, 4, 12) === "ICC_PROFILE\0";
  const isColourTransform = marker === 0xee && textAt(segment, 4, 5) === "Adobe";
  if (isPicture || isColourProfile || isColourTransform) return segment;
  // The JFIF header can end with a small preview, so it is written again with a preview of 0 by 0 pixels.
  if (marker === 0xe0 && textAt(segment, 4, 5) === "JFIF\0" && segment.length >= 18) return Uint8Array.from([0xff, 0xe0, 0, 16, ...segment.subarray(4, 16), 0, 0]);
  return null;
}

function jpegWithoutMetadata(file: Uint8Array): Uint8Array | null {
  const parts = [file.subarray(0, 2)];
  let orientation = 1;
  let at = 2;
  while (at < file.length) {
    if (file[at] !== 0xff) return null;
    const marker = file[at + 1];
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker === 0xd9) {
      parts.push(file.subarray(at, at + 2));
      break;
    }
    const length = readNumber(file, at + 2, 2);
    const end = at + 2 + length;
    if (!(length >= 2 && end <= file.length)) return null;
    const segment = file.subarray(at, end);
    if (marker === 0xe1 && textAt(segment, 4, 6) === EXIF_HEADER && orientation === 1) orientation = orientationOf(segment.subarray(10));
    const kept = jpegSegmentToKeep(marker, segment);
    if (kept) parts.push(kept);
    at = end;
    if (marker !== 0xda) continue;
    // The compressed picture runs to the next marker; 0xff followed by 0 or by a restart marker belongs to it.
    const scan = at;
    while (at < file.length && !(file[at] === 0xff && at + 1 < file.length && file[at + 1] !== 0 && !(file[at + 1] >= 0xd0 && file[at + 1] <= 0xd7))) at++;
    parts.push(file.subarray(scan, at));
  }
  if (orientation !== 1) {
    const payload = [...bytesOf(EXIF_HEADER), ...exifWith(orientation)];
    parts.splice(parts[1]?.[1] === 0xe0 ? 2 : 1, 0, Uint8Array.from([0xff, 0xe1, ...writeNumber(payload.length + 2, 2), ...payload]));
  }
  return join(parts);
}

const PNG_SIGNATURE = "\x89PNG\r\n\x1a\n";
const PNG_KEPT = new Set([
  "IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "cICP", "mDCV", "cLLI", "sBIT", "bKGD", "pHYs",
  // The frames of an animated PNG.
  "acTL", "fcTL", "fdAT",
]);

function crc32(bytes: number[]): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

function pngWithoutMetadata(file: Uint8Array): Uint8Array | null {
  const parts = [file.subarray(0, 8)];
  let orientation = 1;
  let at = 8;
  while (at < file.length) {
    const length = readNumber(file, at, 4);
    const type = textAt(file, at + 4, 4);
    const end = at + 12 + length;
    if (!(end <= file.length)) return null;
    if (type === "eXIf") orientation = orientationOf(file.subarray(at + 8, end - 4));
    if (PNG_KEPT.has(type)) parts.push(file.subarray(at, end));
    if (type === "IEND") {
      if (orientation !== 1) {
        const chunk = [...bytesOf("eXIf"), ...exifWith(orientation)];
        // Right after the header, which comes first.
        parts.splice(2, 0, Uint8Array.from([...writeNumber(chunk.length - 4, 4), ...chunk, ...writeNumber(crc32(chunk), 4)]));
      }
      return join(parts);
    }
    at = end;
  }
  return null;
}

const WEBP_KEPT = new Set(["VP8 ", "VP8L", "VP8X", "ALPH", "ANIM", "ANMF", "ICCP"]);
const WEBP_HAS_EXIF = 0x08;
const WEBP_HAS_XMP = 0x04;

function webpWithoutMetadata(file: Uint8Array): Uint8Array | null {
  const riffEnd = 8 + readNumber(file, 4, 4, true);
  const parts: Uint8Array[] = [];
  let orientation = 1;
  let at = 12;
  while (at < Math.min(riffEnd, file.length)) {
    const type = textAt(file, at, 4);
    const length = readNumber(file, at + 4, 4, true);
    const end = at + 8 + length + (length % 2);
    if (!(at + 8 + length <= file.length)) return null;
    if (type === "EXIF") {
      const exif = file.subarray(at + 8, at + 8 + length);
      orientation = orientationOf(textAt(exif, 0, 6) === EXIF_HEADER ? exif.subarray(6) : exif);
    }
    if (WEBP_KEPT.has(type)) parts.push(file.subarray(at, end));
    at = end;
  }
  if (parts.length === 0) return null;
  if (textAt(parts[0], 0, 4) === "VP8X") {
    const header = parts[0].slice();
    header[8] &= ~(WEBP_HAS_EXIF | WEBP_HAS_XMP);
    if (orientation !== 1) {
      header[8] |= WEBP_HAS_EXIF;
      const exif = exifWith(orientation);
      parts.push(Uint8Array.from([...bytesOf("EXIF"), ...writeNumber(exif.length, 4, true), ...exif]));
    }
    parts[0] = header;
  }
  const body = join(parts);
  return join([Uint8Array.from([...bytesOf("RIFF"), ...writeNumber(body.length + 4, 4, true), ...bytesOf("WEBP")]), body]);
}

// How often an animation repeats, and its colour profile.
const GIF_EXTENSIONS_KEPT = new Set(["NETSCAPE2.0", "ANIMEXTS1.0", "ICCRGBG1012"]);
const colourTableSize = (flags: number): number => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);

const GIF_EXTENSION = 0x21;
const GIF_FRAME = 0x2c;
const GIF_END = 0x3b;

/** The header with its colours, then the extensions and frames, then the end; null when the file doesn't reach its end. */
function gifBlocks(file: Uint8Array): Uint8Array[] | null {
  const afterSubBlocks = (from: number): number => {
    let at = from;
    while (file[at]) at += file[at] + 1;
    return at + 1;
  };
  let at = 13 + colourTableSize(file[10]);
  const blocks = [file.subarray(0, at)];
  while (at < file.length) {
    const start = at;
    if (file[at] === GIF_END) return [...blocks, file.subarray(at, at + 1)];
    if (file[at] === GIF_EXTENSION) at = afterSubBlocks(at + 2);
    else if (file[at] === GIF_FRAME) at = afterSubBlocks(at + 11 + colourTableSize(file[at + 9]));
    else return null;
    blocks.push(file.subarray(start, at));
  }
  return null;
}

function isGifMetadata(block: Uint8Array): boolean {
  if (block[0] !== GIF_EXTENSION) return false;
  return block[1] === 0xfe || (block[1] === 0xff && !GIF_EXTENSIONS_KEPT.has(textAt(block, 3, 11)));
}

function gifWithoutMetadata(file: Uint8Array): Uint8Array | null {
  const blocks = gifBlocks(file);
  return blocks && join(blocks.filter((block) => !isGifMetadata(block)));
}

export function isAnimatedGif(file: Uint8Array): boolean {
  return textAt(file, 0, 4) === "GIF8" && (gifBlocks(file) ?? []).filter((block) => block[0] === GIF_FRAME).length > 1;
}

/** The same picture without metadata, or null for a file this doesn't know how to read. */
export function withoutMetadata(file: Uint8Array): Uint8Array | null {
  if (file[0] === 0xff && file[1] === 0xd8) return jpegWithoutMetadata(file);
  if (textAt(file, 0, 8) === PNG_SIGNATURE) return pngWithoutMetadata(file);
  if (textAt(file, 0, 4) === "RIFF" && textAt(file, 8, 4) === "WEBP") return webpWithoutMetadata(file);
  if (textAt(file, 0, 4) === "GIF8") return gifWithoutMetadata(file);
  return null;
}
