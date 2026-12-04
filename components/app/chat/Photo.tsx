"use client";

import * as React from "react";
import Image from "next/image";
import { RotateCcw } from "@/components/kit/icons";

/** An image of a message: here already, or loaded once it is needed. `opened` gives it at once when it was loaded before. */
export type PhotoSource =
  | { name: string; src: string }
  | { name: string; id: string; opened: () => string | undefined; open: () => Promise<string> };

/** Loads the photo once it is `wanted`. A photo that failed stays failed until `retry`. */
export function usePhoto(photo: PhotoSource, wanted: boolean): { src?: string; failed: boolean; retry: () => void } {
  const id = "src" in photo ? undefined : photo.id;
  const photoRef = React.useRef(photo);
  photoRef.current = photo;
  const [loaded, setLoaded] = React.useState<{ id?: string; src?: string; failed?: boolean }>({});
  const current = loaded.id === id ? loaded : {};
  const src = "src" in photo ? photo.src : (current.src ?? photo.opened());
  const pending = !src && !current.failed && wanted;

  React.useEffect(() => {
    const source = photoRef.current;
    if (!pending || "src" in source) return;
    let shown = true;
    source.open().then(
      (data) => shown && setLoaded({ id, src: data }),
      () => shown && setLoaded({ id, failed: true }),
    );
    return () => {
      shown = false;
    };
  }, [pending, id]);

  return { src, failed: !src && !!current.failed, retry: () => setLoaded({}) };
}

const tile = "size-28 rounded-2xl border border-line";

/** A photo as a tile under its message. It takes its place at once and loads when it comes near the screen. */
export function PhotoTile({ photo, onOpen }: { photo: PhotoSource; onOpen: () => void }): React.JSX.Element {
  const ref = React.useRef<HTMLButtonElement>(null);
  const stored = !("src" in photo);
  const [near, setNear] = React.useState(false);
  const { src, failed, retry } = usePhoto(photo, near);

  React.useEffect(() => {
    const el = ref.current;
    if (!el || !stored) return;
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && setNear(true), {
      root: el.closest("[data-own-scroll]"),
      rootMargin: "400px 0px",
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [stored]);

  return (
    <button
      ref={ref}
      type="button"
      onClick={failed ? retry : onOpen}
      aria-label={failed ? `Load ${photo.name} again` : `Preview ${photo.name}`}
      aria-busy={!src && !failed ? true : undefined}
      className="block cursor-pointer rounded-2xl transition-[filter] duration-150 hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg"
    >
      {src ? (
        <Image unoptimized loading="eager" src={src} alt="" width={112} height={112} className={`${tile} object-cover`} />
      ) : (
        <span className={`${tile} flex flex-col items-center justify-center gap-1.5 bg-surface p-3 text-center text-[11px] leading-tight text-muted`}>
          {failed && (
            <>
              <RotateCcw className="size-3.5" />
              Couldn&apos;t load this photo
            </>
          )}
        </span>
      )}
    </button>
  );
}
