"use client";

import * as React from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Lock } from "@/components/kit/icons";
import { Sheet } from "@/components/kit/Sheet";
import { useMediaQuery } from "@/components/kit/useMounted";
import { Segmented } from "@/components/kit/Segmented";
import { menuStyles } from "@/components/kit/menuStyles";
import { cx } from "@/lib/ui/cx";
import type { ReasoningEffort } from "@/lib/models/reasoning";

export type ModelOption = {
  id: string;
  name: string;
  description?: string;
  tier?: "light" | "heavy" | "more";
  more?: boolean;
  pro?: boolean;
  efforts?: { value: ReasoningEffort; label: string }[];
};

const spring = { type: "spring", bounce: 0, duration: 0.32 } as const;

function Badge({ children, solid }: { children: React.ReactNode; solid?: boolean }) {
  return (
    <span
      className={cx(
        "rounded-full px-1.5 py-px font-mono text-[10px] uppercase tracking-[0.06em]",
        solid ? "bg-inverse text-on-inverse" : "border border-line-strong text-muted",
      )}
    >
      {children}
    </span>
  );
}

type Page = "main" | "more";

const PANEL_GAP = 20;

interface ModelPickerProps {
  options: ModelOption[];
  value: string;
  onChange: (id: string) => void;
  effort?: ReasoningEffort | null;
  onEffortChange?: (effort: ReasoningEffort) => void;
  moreLocked?: boolean;
  onUpgrade?: () => void;
  fixed?: boolean;
}

export function ModelPicker({
  options,
  value,
  onChange,
  effort,
  onEffortChange,
  moreLocked,
  onUpgrade,
  fixed,
}: ModelPickerProps): React.JSX.Element {
  const [open, setOpen] = React.useState(false);
  const [hover, setHover] = React.useState<string | null>(null);
  const [page, setPage] = React.useState<Page>("main");
  const [maxHeight, setMaxHeight] = React.useState<number>();
  const rootRef = React.useRef<HTMLDivElement>(null);
  const sheetRef = React.useRef<HTMLDivElement>(null);
  const focusAfterPageChange = React.useRef(false);
  const mobile = useMediaQuery("(max-width: 639px)");
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const reduce = useReducedMotion();
  const panelId = React.useId();

  const current = options.find((option) => option.id === value) ?? options[0];
  const main = options.filter((option) => !option.more);
  const more = options.filter((option) => option.more);
  const efforts = current?.efforts ?? [];
  const hasEffortPicker = efforts.length > 0 && !!onEffortChange;
  const effortLabel = efforts.find((option) => option.value === effort)?.label;

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !sheetRef.current?.contains(target)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  React.useLayoutEffect(() => {
    if (!open || mobile) return;
    const measure = () => setMaxHeight((triggerRef.current?.getBoundingClientRect().top ?? 0) - PANEL_GAP);
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [open, mobile]);

  const goTo = (next: Page) => {
    focusAfterPageChange.current = true;
    setHover(null);
    setPage(next);
  };

  const focusPage = (element: HTMLDivElement | null) => {
    if (!element || !focusAfterPageChange.current) return;
    focusAfterPageChange.current = false;
    let target: HTMLElement | null;
    if (page === "more") {
      target = element.querySelector<HTMLElement>('[aria-selected="true"]') ??
        element.querySelector<HTMLElement>('[role="option"]');
    } else {
      target = element.querySelector<HTMLElement>("[data-more-models]");
    }
    target?.focus({ preventScroll: true });
  };

  const highlight = (
    <motion.span
      layoutId={`model-picker-highlight-${page}`}
      transition={spring}
      className={cx("absolute inset-0 [border-radius:inherit]", menuStyles.selected)}
    />
  );

  const modelRow = (option: ModelOption, locked = false) => {
    const selected = option.id === current?.id;
    const lit = !mobile && hover ? hover === option.id : selected;
    return (
      <li key={option.id} role="presentation">
        <button
          type="button"
          role="option"
          aria-selected={selected}
          aria-disabled={locked || undefined}
          onPointerEnter={() => setHover(option.id)}
          onFocus={() => setHover(option.id)}
          onClick={() => {
            if (locked) return;
            onChange(option.id);
            if (!option.efforts?.length) setOpen(false);
          }}
          className={cx(
            menuStyles.row,
            "items-center py-2.5 focus-visible:outline-offset-0 max-sm:py-3",
            locked ? "cursor-default" : "cursor-pointer",
          )}
        >
          {lit && !locked && highlight}
          <span className={cx("relative min-w-0 flex-1", locked && "opacity-50")}>
            <span className="flex items-center gap-2">
              <span className="truncate text-sm font-medium tracking-[-0.01em]">{option.name}</span>
              {option.tier && option.tier !== "more" && <Badge>{option.tier}</Badge>}
              {option.pro && locked && <Badge solid>Pro</Badge>}
            </span>
            {option.description && (
              <span className="mt-0.5 block truncate text-[12.5px] text-muted">{option.description}</span>
            )}
          </span>
          {locked ? <Lock className="relative size-3.5 text-muted" /> : (
            <Check
              className={cx(
                "relative transition-opacity duration-150",
                selected ? "opacity-100" : "opacity-0",
              )}
            />
          )}
        </button>
      </li>
    );
  };

  const fixedHead = (
    <div className="px-3 pb-3 pt-4">
      {!mobile && <p className="text-label mb-4 px-0.5 text-muted">Model</p>}
      <div className="flex items-center gap-2 px-0.5">
        <span className="truncate text-sm font-medium tracking-[-0.01em]">{current?.name}</span>
        {current?.tier && current.tier !== "more" && <Badge>{current.tier}</Badge>}
      </div>
      <p className="mt-1 px-0.5 text-[12.5px] leading-snug text-muted">
        Each chat keeps its model. Start a new chat to switch.
      </p>
    </div>
  );

  const mainPage = (
    <>
      {!mobile && <p className="text-label px-3 pb-2 pt-2.5 text-muted">Model</p>}
      <ul role="listbox" aria-label="Model" className="flex flex-col">
        {main.map((option) => modelRow(option, option.pro && moreLocked))}
      </ul>
      {more.length > 0 && (
        <button
          type="button"
          data-more-models
          onPointerEnter={() => setHover("__more")}
          onFocus={() => setHover("__more")}
          onClick={() => goTo("more")}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight") goTo("more");
          }}
          className={cx(
            menuStyles.row,
            "mt-1 cursor-pointer items-center py-2.5 text-muted hover:text-fg focus-visible:outline-offset-0 max-sm:py-3",
          )}
        >
          {!mobile && (hover === "__more" || (!hover && current?.more)) && highlight}
          <span className="relative shrink-0 text-sm tracking-[-0.01em]">More models</span>
          <span className="relative min-w-0 flex-1 truncate text-right text-[12.5px] text-fg">
            {current?.more ? current.name : ""}
          </span>
          {moreLocked && (
            <span className="relative">
              <Badge solid>Pro</Badge>
            </span>
          )}
          <ChevronRight className="relative size-3.5" />
        </button>
      )}
    </>
  );

  const morePage = (
    <div
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") goTo("main");
      }}
    >
      <button
        type="button"
        onPointerEnter={() => setHover("__back")}
        onFocus={() => setHover("__back")}
        onClick={() => goTo("main")}
        className={cx(
          menuStyles.row,
          "cursor-pointer items-center gap-1.5 py-2 text-muted hover:text-fg focus-visible:outline-offset-0",
        )}
      >
        {!mobile && hover === "__back" && highlight}
        <ChevronLeft className="relative size-3.5" />
        <span className="text-label relative">More models</span>
      </button>
      <ul role="listbox" aria-label="More models" className="flex flex-col">
        {more.map((option) => modelRow(option, moreLocked))}
      </ul>
      {moreLocked && (
        <div className="mx-1.5 mb-1 mt-1.5 flex items-center justify-between gap-3 rounded-xl bg-surface px-3 py-2.5">
          <p className="text-[12.5px] leading-snug text-muted">Included with Pro.</p>
          {onUpgrade && (
            <button
              type="button"
              onClick={onUpgrade}
              className="h-7 shrink-0 cursor-pointer rounded-full bg-inverse px-3 text-xs font-medium text-on-inverse transition-[opacity,transform] duration-150 hover:opacity-85 active:scale-[0.97]"
            >
              Upgrade
            </button>
          )}
        </div>
      )}
    </div>
  );

  const body = (
    <>
      {fixed ? fixedHead : (
        <motion.div
          layoutScroll
          className="relative min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain p-1.5"
          onPointerLeave={() => setHover(null)}
        >
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div
              ref={focusPage}
              key={page}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.12, ease: "easeOut" }}
            >
              {page === "more" ? morePage : mainPage}
            </motion.div>
          </AnimatePresence>
        </motion.div>
      )}

      <AnimatePresence initial={false}>
        {hasEffortPicker && (
          <motion.div
            key="effort"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ type: "spring", bounce: 0, duration: 0.35 }}
            className="shrink-0 overflow-hidden"
          >
            <div className="border-t border-line p-3">
              <p className="text-label mb-2.5 px-0.5 text-muted">Thinking</p>
              <Segmented
                id="model-picker-effort"
                label="Thinking"
                size="sm"
                options={efforts}
                value={effort ?? efforts[0].value}
                onChange={onEffortChange}
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );

  const label = (
    <>
      <span className="truncate text-fg">{current?.name}</span>
      {current?.tier && current.tier !== "more" && (
        <span className="@max-[26rem]:hidden">· {current.tier === "light" ? "Light" : "Heavy"}</span>
      )}
      {effortLabel && <span className="@max-[26rem]:hidden">· {effortLabel}</span>}
    </>
  );

  if (!options.length) {
    return (
      <span className="flex h-9 select-none items-center gap-1.5 px-3 font-mono text-[12px] tracking-[-0.01em] text-muted">
        <span className="text-fg">DeepSeek V4.1 Flash</span>
        <span className="@max-[26rem]:hidden">· Light</span>
      </span>
    );
  }

  if (fixed && !hasEffortPicker) {
    return (
      <span className="flex h-9 items-center gap-1.5 px-3 font-mono text-[12px] tracking-[-0.01em] text-muted">
        {label}
      </span>
    );
  }

  return (
    <div ref={rootRef} className="relative min-w-0">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          if (!open) {
            setPage(current?.more ? "more" : "main");
            setHover(null);
          }
          setOpen((o) => !o);
        }}
        className={cx(
          "flex h-9 max-w-full cursor-pointer items-center gap-1.5 rounded-full px-3 font-mono text-[12px] tracking-[-0.01em] transition-[background-color,color,transform] duration-150 active:scale-[0.97]",
          open ? "bg-surface text-fg" : "text-muted hover:bg-surface hover:text-fg",
        )}
      >
        {label}
        <ChevronDown
          className={cx("size-3.5 shrink-0 transition-transform duration-300 ease-out-soft", open && "rotate-180")}
        />
      </button>

      <AnimatePresence>
        {open && !mobile && (
          <motion.div
            id={panelId}
            role="dialog"
            aria-label="Model"
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: 4, scale: 0.98, transition: { duration: 0.14 } }}
            transition={spring}
            style={{ maxHeight }}
            className={cx(
              menuStyles.panel,
              "absolute bottom-full right-0 z-50 mb-2 flex w-[min(340px,calc(100vw-2rem))] origin-bottom-right flex-col overflow-hidden",
            )}
          >
            {body}
          </motion.div>
        )}
      </AnimatePresence>

      <Sheet
        open={open && mobile}
        onClose={() => setOpen(false)}
        title="Model"
        id={panelId}
        panelRef={sheetRef}
      >
        {body}
      </Sheet>
    </div>
  );
}
