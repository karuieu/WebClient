"use client";

import * as React from "react";
import { cx } from "@/lib/ui/cx";

/** Built from spans, so that it can also stand inside a paragraph. */
export function SideScroll({ className, children }: { className?: string; children: React.ReactNode }): React.JSX.Element {
  const scrollRef = React.useRef<HTMLSpanElement>(null);
  const [hasMoreRight, setHasMoreRight] = React.useState(false);

  const updateHint = React.useCallback(() => {
    const el = scrollRef.current;
    if (el) setHasMoreRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  }, []);

  React.useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    updateHint();
    const observer = new ResizeObserver(updateHint);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [updateHint]);

  return (
    <span
      ref={scrollRef}
      onScroll={updateHint}
      className={cx(
        "block overflow-x-auto",
        hasMoreRight && "[mask-image:linear-gradient(to_right,black_calc(100%-40px),transparent)]",
        className,
      )}
    >
      {children}
    </span>
  );
}
