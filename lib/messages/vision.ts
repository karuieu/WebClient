import { base64ToUint8Array, bytesToBase64 } from "@/lib/account/crypto";
import { withoutMetadata } from "@/lib/messages/imageMetadata";
import { parseSkillReference, type SkillReference } from "@/lib/messages/skillInvocation";
import { type ArtifactReference, parseArtifactReferences } from "@/lib/messages/artifactReference";
import type { ModelImage } from "@/lib/messages/context";
import { modelFacts } from "@/lib/models/catalog";
import { type DataFile, dataFileForAI, type MessageDataFile, parseDataFiles } from "@/lib/messages/dataFiles";

// Images and text attachments in chat. A message's ciphertext holds a JSON envelope that lists them; models
// that cannot read images are never sent them.

export interface ChatImage {
  name: string;
  mime: string;
  data: string;
  description?: string;
}

export interface StoredPhoto {
  id: string;
  name: string;
  mime: string;
}

type MessageImage = ChatImage | StoredPhoto;

// The backend takes up to 5 photos per message and 5 MiB per photo, so the limits must stay the same. Data files,
// charts and files made by code are stored as photos too.
export const MAX_IMAGES_PER_MESSAGE = 5;
const MAX_STORED_BYTES = 5 * 1024 ** 2;
const SEALING_BYTES = 28;

export function fitsInMessage(data: string): boolean {
  return ((data.length - data.indexOf(",")) * 3) / 4 + SEALING_BYTES <= MAX_STORED_BYTES;
}

const MAX_IMAGE_DATAURL_CHARS = 6_000_000;

const MAX_IMAGE_DIMENSION = 2048;

export interface ChatTextFile {
  name: string;
  content: string;
}

export type ChatFile = ChatTextFile | DataFile;

export const MAX_TEXT_FILES_PER_MESSAGE = 5;
export const MAX_TEXT_FILE_CHARS = 200_000;

const TEXT_FILE_EXTENSIONS = new Set([
  ".txt",
  ".md",
  ".markdown",
  ".csv",
  ".tsv",
  ".json",
  ".yaml",
  ".yml",
  ".xml",
  ".html",
  ".htm",
  ".css",
  ".js",
  ".jsx",
  ".ts",
  ".tsx",
  ".py",
  ".go",
  ".rs",
  ".java",
  ".c",
  ".h",
  ".cpp",
  ".hpp",
  ".cs",
  ".rb",
  ".php",
  ".sh",
  ".sql",
  ".ini",
  ".toml",
  ".env",
  ".log",
]);

export function isTextFile(file: File): boolean {
  if (file.type.startsWith("text/")) return true;
  if (file.type === "application/json" || file.type === "application/xml") return true;
  const dot = file.name.lastIndexOf(".");
  if (dot === -1) return file.type === "";
  return TEXT_FILE_EXTENSIONS.has(file.name.slice(dot).toLowerCase());
}

export function modelSupportsImages(modelId: string): boolean {
  return modelFacts(modelId)?.images ?? false;
}

export const IMAGES_UNSUPPORTED_NOTE = "This model can't read images. Change the model to send one.";

const ATTACHMENT_MARK = '{"karui_att":1';

// Stored photos and data files have keys of their own: an app from before them doesn't read those, and still shows
// the text.
export function packMessageContent(
  text: string,
  images: MessageImage[],
  files: (ChatTextFile | MessageDataFile)[] = [],
  skill?: SkillReference,
  artifacts?: ArtifactReference[],
): string {
  if (images.length === 0 && files.length === 0 && !skill && !artifacts?.length) return text;

  const photos = images.filter((image) => !("data" in image));
  const dataFiles = files.filter((file) => !("content" in file));
  return JSON.stringify({
    karui_att: 1,
    text,
    images: images.filter((image) => "data" in image),
    files: files.filter((file) => "content" in file),
    ...(photos.length ? { photos } : {}),
    ...(dataFiles.length ? { data_files: dataFiles } : {}),
    ...(skill ? { skill } : {}),
    ...(artifacts?.length ? { artifacts } : {}),
  });
}

interface ParsedMessageContent {
  text: string;
  images: MessageImage[];
  files: ChatTextFile[];
  dataFiles?: MessageDataFile[];
  skill?: SkillReference;
  artifacts?: ArtifactReference[];
}

export function parseMessageContent(content: string): ParsedMessageContent {
  const plain: ParsedMessageContent = { text: content, images: [], files: [] };
  if (!content.startsWith(ATTACHMENT_MARK)) return plain;

  try {
    const parsed = JSON.parse(content) as {
      karui_att?: number;
      text?: string;
      images?: ChatImage[];
      photos?: StoredPhoto[];
      files?: ChatTextFile[];
      data_files?: unknown;
      skill?: unknown;
      artifacts?: unknown;
    };
    if (parsed.karui_att !== 1) return plain;

    const skill = parseSkillReference(parsed.skill);
    const artifacts = parseArtifactReferences(parsed.artifacts);
    const dataFiles = parseDataFiles(parsed.data_files);
    const storedImages = Array.isArray(parsed.images)
      ? parsed.images.filter((image) => image && typeof image.data === "string")
      : [];
    const storedPhotos = Array.isArray(parsed.photos)
      ? parsed.photos.filter((photo) => photo && typeof photo.id === "string")
      : [];
    const files = Array.isArray(parsed.files)
      ? parsed.files.filter((file) => file && typeof file.content === "string")
      : [];
    return {
      text: typeof parsed.text === "string" ? parsed.text : "",
      images: [...storedImages, ...storedPhotos],
      files,
      ...(dataFiles.length ? { dataFiles } : {}),
      ...(skill ? { skill } : {}),
      ...(artifacts ? { artifacts } : {}),
    };
  } catch {
    return plain;
  }
}

export function turnContentForAI(
  content: string,
  readsImages: boolean,
  openPhoto: (photo: StoredPhoto) => Promise<string> = (photo) =>
    Promise.reject(new Error(`The photo “${photo.name}” can't be loaded.`)),
): { content: string; images?: ModelImage[] } {
  const { text, images, files, dataFiles = [] } = parseMessageContent(content);

  let out = text;
  for (const file of files) {
    out += `\n\n<attached_file name="${file.name || "file"}">\n${file.content}\n</attached_file>`;
  }
  for (const file of dataFiles) out += `\n\n${dataFileForAI(file)}`;

  if (images.length === 0) return { content: out.trim() };

  if (readsImages) {
    return {
      content: out.trim(),
      images: images.map((image) => ("data" in image ? image.data : () => openPhoto(image))),
    };
  }

  for (const image of images) {
    const attachedDescription = "data" in image ? image.description?.trim() : undefined;
    const description = attachedDescription || "(image omitted — this model can't read images)";
    out += `\n\n<attached_image name="${image.name || "image"}">\n${description}\n</attached_image>`;
  }
  return { content: out.trim() };
}

function readAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Failed to load image"));
    image.src = src;
  });
}

function drawScaled(image: HTMLImageElement, maxDim: number, quality: number): string {
  const scale = Math.min(1, maxDim / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is not supported");

  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", quality);
}

export async function fileToChatImage(file: File): Promise<ChatImage> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Only image files are supported.");
  }

  const original = await readAsDataURL(file);
  const image = await loadImage(original);

  const fitsDimension = Math.max(image.width, image.height) <= MAX_IMAGE_DIMENSION;
  const smallEnough = fitsDimension && original.length <= 1_500_000;
  if (smallEnough) {
    const picture = withoutMetadata(base64ToUint8Array(original.slice(original.indexOf(",") + 1)));
    if (picture) {
      return {
        name: file.name,
        mime: file.type,
        data: `data:${file.type};base64,${bytesToBase64(picture)}`,
      };
    }
    return { name: file.name, mime: "image/jpeg", data: drawScaled(image, MAX_IMAGE_DIMENSION, 0.95) };
  }

  let data = drawScaled(image, MAX_IMAGE_DIMENSION, 0.85);
  if (data.length > MAX_IMAGE_DATAURL_CHARS) {
    data = drawScaled(image, 1280, 0.75);
  }
  if (data.length > MAX_IMAGE_DATAURL_CHARS) {
    throw new Error("Image is too large to attach.");
  }
  return { name: file.name, mime: "image/jpeg", data };
}
