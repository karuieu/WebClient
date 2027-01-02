export const menuStyles = {
  panel: "rounded-2xl border border-line bg-elevated font-sans text-fg shadow-soft",
  // For a popup of Base UI, which sets these attributes and the corner it grows from.
  motion:
    "origin-(--transform-origin) outline-none transition-[opacity,scale] duration-200 ease-out-soft data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-[0.98] data-ending-style:opacity-0 data-ending-style:duration-100 motion-reduce:scale-100!",
  row: "relative flex min-h-9 w-full gap-2.5 rounded-xl px-3 text-left text-[13.5px] tracking-[-0.01em] outline-none transition-colors duration-100 motion-reduce:transition-none max-sm:min-h-11",
  selected: "bg-surface",
} as const;

export const popupPosition = { sideOffset: 6, collisionPadding: 8 } as const;
