"use client";

import * as React from "react";

const FIRST_DRAWN = 20;

/**
 * The messages of a chat as rows of `content`. In a long chat the newest show at once and the older ones are drawn above them
 * right after, without moving what is on screen. `drawAll` skips that, for a jump to a message that may not be drawn yet.
 * Only the drawing waits: a prompt is built from the whole history. The state is here and not in the chat, so a step draws
 * only its own rows, and scrolling doesn't start it over.
 */
export function NewestFirst({
  rows,
  ready,
  drawAll,
  scroller,
  content,
  onAdded,
}: {
  rows: React.ReactElement[];
  ready: boolean;
  drawAll: boolean;
  scroller: React.RefObject<HTMLElement | null>;
  content: React.RefObject<HTMLElement | null>;
  /** Older rows came in above and moved the scroll position down by `height`: the user didn't scroll. */
  onAdded: (height: number) => void;
}): React.JSX.Element {
  // How many rows at the start are not drawn yet. A count from the start, so a new message doesn't push one out.
  const count = rows.length;
  const [undrawn, setUndrawn] = React.useState<number | null>(null);
  if (ready && undrawn === null) setUndrawn(Math.max(0, count - FIRST_DRAWN));
  else if (drawAll && undrawn) setUndrawn(0);

  React.useEffect(() => {
    // Not every browser has scroll anchoring, so the position is kept below; until all is drawn the browser's own must not add to it.
    if (scroller.current) scroller.current.style.overflowAnchor = undrawn ? "none" : "";
    if (!undrawn) return;
    // The second frame starts only after the first one, with the newest messages, is on screen.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        // Each step draws as many as are there already: few large steps cost much less in layout than many small ones.
        React.startTransition(() => setUndrawn((left) => Math.max(0, 2 * (left ?? 0) - count)));
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [undrawn, count, scroller]);

  const from = Math.min(undrawn ?? 0, Math.max(0, count - FIRST_DRAWN));
  const drawnFrom = React.useRef(from);
  React.useLayoutEffect(() => {
    const added = drawnFrom.current - from;
    drawnFrom.current = from;
    const view = scroller.current;
    const drawn = content.current?.children;
    if (!view || !drawn) return;
    const firstBefore = drawn[added];
    if (added <= 0 || !(firstBefore instanceof HTMLElement) || !(drawn[0] instanceof HTMLElement)) return;
    const height = firstBefore.offsetTop - drawn[0].offsetTop;
    view.scrollTop += height;
    onAdded(height);
  }, [from, scroller, content, onAdded]);

  return <>{from === 0 ? rows : rows.slice(from)}</>;
}
