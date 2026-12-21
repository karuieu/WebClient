"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { cx } from "@/lib/ui/cx";
import { Check } from "@/components/kit/icons";
import { Sheet } from "@/components/kit/Sheet";
import { useMediaQuery, useMounted } from "@/components/kit/useMounted";
import { menuStyles } from "@/components/kit/menuStyles";

export type MenuItem =
  | {
    type?: "item";
    label: string;
    icon?: React.ReactNode;
    onSelect: () => void;
    danger?: boolean;
    hint?: string;
    checked?: boolean;
  }
  | { type: "separator" }
  | { type: "header"; content: React.ReactNode };

type Placement = "bottom-end" | "bottom-start" | "top-start" | "top-end";

const GAP = 6;
const EDGE = 8;

type Side = "top" | "bottom";
type Align = "start" | "end";

function splitPlacement(placement: Placement): [Side, Align] {
  return placement.split("-") as [Side, Align];
}

function panelPosition(
  rect: DOMRect,
  placement: Placement,
  panel: { width: number; height: number },
): React.CSSProperties {
  const [side, align] = splitPlacement(placement);
  const below = window.innerHeight - rect.bottom - GAP - EDGE;
  const above = rect.top - GAP - EDGE;
  const fromTop = side === "top"
    ? above >= panel.height || above > below
    : below < panel.height && above > below;
  const top = fromTop ? rect.top - GAP - panel.height : rect.bottom + GAP;
  const left = align === "start" ? rect.left : rect.right - panel.width;
  return {
    top: Math.max(EDGE, Math.min(top, window.innerHeight - panel.height - EDGE)),
    left: Math.max(EDGE, Math.min(left, window.innerWidth - panel.width - EDGE)),
    transformOrigin: `${fromTop ? "bottom" : "top"} ${align === "start" ? "left" : "right"}`,
  };
}

function triggerPosition(rect: DOMRect, placement: Placement): React.CSSProperties {
  const [side, align] = splitPlacement(placement);
  const style: React.CSSProperties = {};
  if (side === "bottom") style.top = rect.bottom + GAP;
  else style.bottom = window.innerHeight - rect.top + GAP;
  if (align === "start") style.left = Math.max(EDGE, rect.left);
  else style.right = Math.max(EDGE, window.innerWidth - rect.right);
  style.transformOrigin = `${side === "bottom" ? "top" : "bottom"} ${align === "start" ? "left" : "right"}`;
  return style;
}

export function Menu({
  label,
  items,
  placement = "bottom-end",
  className,
  panelClassName,
  sheetTitle,
  onOpenChange,
  children,
}: {
  label: string;
  items: MenuItem[];
  placement?: Placement;
  className?: string;
  panelClassName?: string;
  sheetTitle?: string;
  onOpenChange?: (open: boolean) => void;
  children: (props: { open: boolean; triggerProps: React.ComponentProps<"button"> }) => React.ReactNode;
}): React.JSX.Element {
  const [open, setOpenState] = React.useState(false);
  const [style, setStyle] = React.useState<React.CSSProperties>({});
  const panelRef = React.useRef<HTMLDivElement>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const reduce = useReducedMotion();
  const mounted = useMounted();
  const id = React.useId();
  const fromTop = placement.startsWith("top");
  const viaKeyboard = React.useRef(false);
  const asSheet = useMediaQuery("(max-width: 639px)") && !!sheetTitle;

  const setOpen = React.useCallback(
    (v: boolean) => {
      if (v && triggerRef.current) {
        setStyle(triggerPosition(triggerRef.current.getBoundingClientRect(), placement));
      }
      setOpenState(v);
      onOpenChange?.(v);
    },
    [onOpenChange, placement],
  );

  const focusItem = React.useCallback((dir: 1 | -1 | "first" | "last") => {
    const items = Array.from(
      panelRef.current?.querySelectorAll<HTMLButtonElement>("[role^=menuitem]") ?? [],
    );
    if (!items.length) return;
    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    let nextIndex = (currentIndex + Number(dir) + items.length) % items.length;
    if (dir === "first") nextIndex = 0;
    else if (dir === "last") nextIndex = items.length - 1;
    items[nextIndex].focus();
  }, []);

  React.useLayoutEffect(() => {
    if (!open || asSheet || !panelRef.current || !triggerRef.current) return;
    const panel = panelRef.current;
    setStyle(
      panelPosition(triggerRef.current.getBoundingClientRect(), placement, {
        width: panel.offsetWidth,
        height: panel.offsetHeight,
      }),
    );
  }, [open, asSheet, placement]);

  React.useEffect(() => {
    if (!open || asSheet) return;
    const anchor = triggerRef.current?.getBoundingClientRect();
    const frame = requestAnimationFrame(() => {
      if (viaKeyboard.current) focusItem("first");
      else panelRef.current?.focus({ preventScroll: true });
    });
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!panelRef.current?.contains(target) && !triggerRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    const close = () => setOpen(false);
    const onScroll = () => {
      if (!anchor) {
        close();
        return;
      }
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) {
        close();
        return;
      }
      const moved = Math.abs(rect.top - anchor.top) > 1 || Math.abs(rect.left - anchor.left) > 1;
      if (moved) close();
    };
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, asSheet, setOpen, focusItem]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const keys: Record<string, () => void> = {
      ArrowDown: () => focusItem(1),
      ArrowUp: () => focusItem(panelRef.current === document.activeElement ? "last" : -1),
      Home: () => focusItem("first"),
      End: () => focusItem("last"),
    };
    if (e.key === "Escape") {
      e.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    } else if (keys[e.key]) {
      e.preventDefault();
      keys[e.key]();
    } else if (e.key === "Tab") {
      e.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    }
  };

  return (
    <div className={className}>
      {children({
        open,
        triggerProps: {
          ref: triggerRef,
          type: "button",
          "aria-haspopup": "menu",
          "aria-expanded": open,
          "aria-controls": open ? id : undefined,
          onClick: (e) => {
            e.preventDefault();
            e.stopPropagation();
            viaKeyboard.current = e.detail === 0;
            setOpen(!open);
          },
        },
      })}

      {asSheet && sheetTitle && (
        <Sheet open={open} onClose={() => setOpen(false)} title={sheetTitle}>
          <div className="flex flex-col px-2 pt-1">
            {items.map((item, i) => {
              if (item.type === "separator") {
                return <div key={i} role="separator" className="mx-3 my-1.5 h-px bg-line" />;
              }
              if (item.type === "header") {
                return (
                  <div key={i} className="px-3 pb-1.5 pt-3">
                    {item.content}
                  </div>
                );
              }
              return (
                <button
                  key={i}
                  type="button"
                  aria-checked={item.checked}
                  role={item.checked === undefined ? undefined : "menuitemcheckbox"}
                  onClick={() => {
                    setOpen(false);
                    item.onSelect();
                  }}
                  className={cx(
                    "flex h-12 w-full cursor-pointer items-center gap-3 rounded-xl px-3 text-left text-[15px] tracking-[-0.01em] transition-colors duration-100",
                    item.danger ? "text-danger active:bg-danger/10" : "text-fg active:bg-surface",
                  )}
                >
                  {item.icon && (
                    <span className={cx("grid place-items-center", !item.danger && "text-muted")}>
                      {item.icon}
                    </span>
                  )}
                  <span className="flex-1">{item.label}</span>
                  {item.hint && <span className="font-mono text-[12px] text-muted">{item.hint}</span>}
                  {item.checked !== undefined && (
                    <Check className={cx(item.checked ? "opacity-100" : "opacity-0")} />
                  )}
                </button>
              );
            })}
          </div>
        </Sheet>
      )}
      {mounted &&
        !asSheet &&
        createPortal(
          <AnimatePresence>
            {open && (
              <motion.div
                ref={panelRef}
                id={id}
                role="menu"
                aria-label={label}
                tabIndex={-1}
                data-focus="within"
                onKeyDown={onKeyDown}
                style={style}
                initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: fromTop ? 4 : -4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.98, transition: { duration: 0.12 } }}
                transition={{ type: "spring", bounce: 0, duration: 0.28 }}
                className={cx(
                  menuStyles.panel,
                  "fixed z-[90] max-h-[calc(100dvh-1rem)] min-w-[200px] max-w-[calc(100vw-1rem)] overflow-y-auto p-1.5",
                  panelClassName,
                )}
              >
                {items.map((item, i) => {
                  if (item.type === "separator") {
                    return <div key={i} role="separator" className="mx-2 my-1.5 h-px bg-line" />;
                  }
                  if (item.type === "header") {
                    return (
                      <div key={i} className="px-3 pb-2 pt-1.5">
                        {item.content}
                      </div>
                    );
                  }
                  return (
                    <button
                      key={i}
                      type="button"
                      role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
                      aria-checked={item.checked}
                      tabIndex={-1}
                      data-focus="within"
                      onPointerMove={(event) => event.currentTarget.focus({ preventScroll: true })}
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpen(false);
                        item.onSelect();
                      }}
                      className={cx(
                        menuStyles.row,
                        "cursor-pointer items-center",
                        item.danger
                          ? "text-danger focus:bg-danger/10 active:bg-danger/10"
                          : cx("text-fg", menuStyles.interactive),
                      )}
                    >
                      {item.icon && (
                        <span className={cx("grid place-items-center", !item.danger && "text-muted")}>
                          {item.icon}
                        </span>
                      )}
                      <span className="flex-1">{item.label}</span>
                      {item.hint && <span className="font-mono text-[11px] text-muted">{item.hint}</span>}
                      {item.checked !== undefined && (
                        <Check
                          className={cx(
                            "transition-opacity duration-150",
                            item.checked ? "opacity-100" : "opacity-0",
                          )}
                        />
                      )}
                    </button>
                  );
                })}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </div>
  );
}
