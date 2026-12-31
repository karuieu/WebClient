"use client";

import { useCallback, useRef, useState } from "react";
import {
  type ChatImage,
  type ChatTextFile,
  fileToChatImage,
  IMAGES_UNSUPPORTED_NOTE,
  isTextFile,
  MAX_IMAGES_PER_MESSAGE,
  MAX_TEXT_FILE_CHARS,
  MAX_TEXT_FILES_PER_MESSAGE,
} from "@/lib/messages/vision";
import { isAnimatedGif } from "@/lib/messages/imageMetadata";
import { extractPdfPages, joinPages } from "@/lib/projects/pdfText";
import { isPdf, MAX_PDF_BYTES } from "@/lib/projects/projectFiles";
import { formatBytes } from "@/lib/ui/formatBytes";

export const FILE_ACCEPT =
  "application/pdf,.pdf,text/*,.md,.markdown,.csv,.tsv,.json,.yaml,.yml,.xml,.html,.css,.js,.jsx,.ts,.tsx,.py,.go,.rs,.java,.c,.h,.cpp,.hpp,.cs,.rb,.php,.sh,.sql,.ini,.toml,.env,.log";

interface ImageAttachments {
  images: ChatImage[];
  isProcessing: boolean;
  addFiles: (files: FileList | File[]) => Promise<void>;
  removeImage: (index: number) => void;
  setImages: (images: ChatImage[]) => void;
}

export function useImageAttachments(
  onError: (message: string) => void,
  allowed: boolean,
  onNotice: (message: string) => void,
): ImageAttachments {
  const [images, setImages] = useState<ChatImage[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const countRef = useRef(0);
  countRef.current = images.length;

  const addFiles = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files).filter((file) => file.type.startsWith("image/"));
      if (list.length === 0) return;
      if (!allowed) {
        onError(IMAGES_UNSUPPORTED_NOTE);
        return;
      }

      setIsProcessing(true);
      let count = countRef.current;
      let animated = false;
      for (const file of list) {
        if (count >= MAX_IMAGES_PER_MESSAGE) {
          onError(`You can attach up to ${MAX_IMAGES_PER_MESSAGE} images per message.`);
          break;
        }
        try {
          const image = await fileToChatImage(file);
          count += 1;
          setImages((prev) => (prev.length >= MAX_IMAGES_PER_MESSAGE ? prev : [...prev, image]));
          if (!animated && file.type === "image/gif") {
            animated = isAnimatedGif(new Uint8Array(await file.arrayBuffer()));
          }
        } catch (error) {
          onError(error instanceof Error ? error.message : "Failed to attach image");
        }
      }
      if (animated) onNotice("The model sees only the first frame of a GIF.");
      setIsProcessing(false);
    },
    [onError, allowed, onNotice],
  );

  const removeImage = useCallback((index: number) => {
    setImages((prev) => prev.filter((_, i) => i !== index));
  }, []);

  return { images, isProcessing, addFiles, removeImage, setImages };
}

const PASTE_FILE_CHARS = 4000;
const PASTE_FILE_LINES = 80;

export function pastedTextFile(text: string): File | undefined {
  const lines = text.split("\n").length;
  if (text.length < PASTE_FILE_CHARS && lines < PASTE_FILE_LINES) return undefined;
  return new File([text], "Pasted.txt", { type: "text/plain" });
}

function pdfReadError(error: unknown): string {
  const kind = error instanceof Error ? error.name : "";
  if (kind === "PasswordException") return "is locked with a password. Remove the password and add it again.";
  if (kind === "InvalidPDFException") return "is damaged or isn't a real PDF, so it can't be read.";
  return "couldn't be read. Try adding it again.";
}

async function readPdf(file: File): Promise<string[]> {
  if (file.size > MAX_PDF_BYTES) {
    throw new Error(`"${file.name}" is too large to attach (max ${formatBytes(MAX_PDF_BYTES)}).`);
  }
  const pages = await extractPdfPages(file).catch((error: unknown) => {
    throw new Error(`"${file.name}" ${pdfReadError(error)}`);
  });
  if (!pages.some(Boolean)) {
    throw new Error(`"${file.name}" has no text to read. It looks like a scan, and Karui can't read scans.`);
  }
  return pages;
}

async function readFile(file: File): Promise<{ content: string; notice?: string }> {
  const pages = isPdf(file.name, file.type) ? await readPdf(file) : null;
  const content = pages ? joinPages(pages) : await file.text();
  if (content.length > MAX_TEXT_FILE_CHARS) {
    const [length, limit] = [content.length, MAX_TEXT_FILE_CHARS].map((count) => count.toLocaleString());
    throw new Error(
      `"${file.name}" is too long to attach: its text has ${length} characters and the limit is ${limit}.`,
    );
  }
  const blank = pages?.filter((page) => !page).length;
  return blank
    ? { content, notice: `Pages without text in "${file.name}": ${blank} of ${pages.length}. Karui can't read scans.` }
    : { content };
}

interface TextFileEntry {
  id: string;
  name: string;
  content: string | null;
}

interface TextFileAttachments {
  /** Every added file, in order. One still being read has no content yet. */
  entries: TextFileEntry[];
  addFiles: (input: FileList | File[]) => Promise<void>;
  removeFile: (id: string) => void;
  setFiles: (files: ChatTextFile[]) => void;
}

export function useTextFileAttachments(
  onError: (message: string) => void,
  onNotice: (message: string) => void,
): TextFileAttachments {
  const [entries, setEntries] = useState<TextFileEntry[]>([]);
  const latest = useRef(entries);
  const update = useCallback((next: TextFileEntry[]) => {
    latest.current = next;
    setEntries(next);
  }, []);

  const addFiles = useCallback(
    async (input: FileList | File[]) => {
      const list = Array.from(input).filter(
        (file) => !file.type.startsWith("image/") && (isPdf(file.name, file.type) || isTextFile(file)),
      );
      const room = MAX_TEXT_FILES_PER_MESSAGE - latest.current.length;
      if (list.length > room) onError(`You can attach up to ${MAX_TEXT_FILES_PER_MESSAGE} files per message.`);
      const added = list.slice(0, room).map((file) => ({ id: crypto.randomUUID(), file }));
      if (added.length === 0) return;
      update([...latest.current, ...added.map(({ id, file }) => ({ id, name: file.name, content: null }))]);

      const removed = (id: string) => !latest.current.some((entry) => entry.id === id);
      for (const { id, file } of added) {
        if (removed(id)) continue;
        try {
          const { content, notice } = await readFile(file);
          if (removed(id)) continue;
          if (notice) onNotice(notice);
          update(latest.current.map((entry) => (entry.id === id ? { ...entry, content } : entry)));
        } catch (error) {
          if (removed(id)) continue;
          update(latest.current.filter((entry) => entry.id !== id));
          onError(error instanceof Error ? error.message : "Failed to attach file");
        }
      }
    },
    [onError, onNotice, update],
  );

  const removeFile = useCallback(
    (id: string) => update(latest.current.filter((entry) => entry.id !== id)),
    [update],
  );

  const setFiles = useCallback(
    (files: ChatTextFile[]) =>
      update(files.map(({ name, content }) => ({ id: crypto.randomUUID(), name, content }))),
    [update],
  );

  return { entries, addFiles, removeFile, setFiles };
}

interface DropHandlers {
  onDragEnter: React.DragEventHandler;
  onDragOver: React.DragEventHandler;
  onDragLeave: React.DragEventHandler;
  onDrop: React.DragEventHandler;
}

interface FileDrop {
  isDragging: boolean;
  dropHandlers: DropHandlers;
}

export function useFileDrop(onFiles: (files: FileList | File[]) => void): FileDrop {
  const [isDragging, setIsDragging] = useState(false);
  const dragDepth = useRef(0);
  const isFileDrag = (event: React.DragEvent) => Array.from(event.dataTransfer.types).includes("Files");

  const onDragEnter = useCallback((event: React.DragEvent) => {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    dragDepth.current += 1;
    setIsDragging(true);
  }, []);

  const onDragOver = useCallback((event: React.DragEvent) => {
    if (isFileDrag(event)) event.preventDefault();
  }, []);

  const onDragLeave = useCallback((event: React.DragEvent) => {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setIsDragging(false);
  }, []);

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      if (!isFileDrag(event)) return;
      event.preventDefault();
      dragDepth.current = 0;
      setIsDragging(false);
      if (event.dataTransfer.files.length > 0) onFiles(event.dataTransfer.files);
    },
    [onFiles],
  );

  return { isDragging, dropHandlers: { onDragEnter, onDragOver, onDragLeave, onDrop } };
}
