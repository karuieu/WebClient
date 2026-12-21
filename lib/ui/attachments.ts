"use client";

import { useCallback, useRef, useState } from "react";
import {
  type ChatImage,
  type ChatTextFile,
  fileToChatImage,
  fileToChatTextFile,
  IMAGES_UNSUPPORTED_NOTE,
  isTextFile,
  MAX_IMAGES_PER_MESSAGE,
  MAX_TEXT_FILES_PER_MESSAGE,
} from "@/lib/messages/vision";
import { isAnimatedGif } from "@/lib/messages/imageMetadata";

export const TEXT_FILE_ACCEPT =
  "text/*,.md,.markdown,.csv,.tsv,.json,.yaml,.yml,.xml,.html,.css,.js,.jsx,.ts,.tsx,.py,.go,.rs,.java,.c,.h,.cpp,.hpp,.cs,.rb,.php,.sh,.sql,.ini,.toml,.env,.log";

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

interface TextFileAttachments {
  files: ChatTextFile[];
  isProcessing: boolean;
  addFiles: (input: FileList | File[]) => Promise<void>;
  removeFile: (index: number) => void;
  setFiles: (files: ChatTextFile[]) => void;
}

export function useTextFileAttachments(onError: (message: string) => void): TextFileAttachments {
  const [files, setFiles] = useState<ChatTextFile[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const countRef = useRef(0);
  countRef.current = files.length;

  const addFiles = useCallback(
    async (input: FileList | File[]) => {
      const list = Array.from(input).filter((file) => !file.type.startsWith("image/") && isTextFile(file));
      if (list.length === 0) return;

      setIsProcessing(true);
      let count = countRef.current;
      for (const file of list) {
        if (count >= MAX_TEXT_FILES_PER_MESSAGE) {
          onError(`You can attach up to ${MAX_TEXT_FILES_PER_MESSAGE} files per message.`);
          break;
        }
        try {
          const chatFile = await fileToChatTextFile(file);
          count += 1;
          setFiles((prev) => (prev.length >= MAX_TEXT_FILES_PER_MESSAGE ? prev : [...prev, chatFile]));
        } catch (error) {
          onError(error instanceof Error ? error.message : "Failed to attach file");
        }
      }
      setIsProcessing(false);
    },
    [onError],
  );

  const removeFile = useCallback((index: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== index));
  }, []);

  return { files, isProcessing, addFiles, removeFile, setFiles };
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
