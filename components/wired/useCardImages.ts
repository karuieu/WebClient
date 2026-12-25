import { type Dispatch, type SetStateAction, useEffect, useRef } from "react";
import { fetchCardImage } from "@/lib/chat/cardImages";
import type { CardImages } from "@/components/wired/messageView";

export function useCardImageLoader(
  addresses: string[],
  setImages: Dispatch<SetStateAction<CardImages>>,
): void {
  const started = useRef(new Set<string>());
  const blobs = useRef<string[]>([]);
  const onPage = useRef(false);
  const wanted = [...new Set(addresses)].join("\n");

  useEffect(() => {
    const uniqueAddresses = wanted ? wanted.split("\n") : [];
    for (const address of uniqueAddresses) {
      if (started.current.has(address)) continue;
      started.current.add(address);
      fetchCardImage(address).then(
        (src) => {
          if (!onPage.current) return URL.revokeObjectURL(src);
          blobs.current.push(src);
          setImages((current) => new Map(current).set(address, { state: "shown", src }));
        },
        () => setImages((current) => new Map(current).set(address, { state: "failed" })),
      );
    }
  }, [wanted, setImages]);

  useEffect(() => {
    const urls = blobs.current;
    onPage.current = true;
    return () => {
      onPage.current = false;
      urls.forEach((src) => URL.revokeObjectURL(src));
    };
  }, []);
}
