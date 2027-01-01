"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { cx } from "@/lib/ui/cx";
import { useMounted } from "@/components/kit/useMounted";

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), textarea, select, [tabindex]:not([tabindex="-1"])';

export function useModalFocus(
  open: boolean,
  panelRef: React.RefObject<HTMLElement | null>,
  step?: string,
): (e: React.KeyboardEvent) => void {
  const returnFocus = React.useRef<HTMLElement | null>(null);

  React.useEffect(() => {
    if (!open) return;
    returnFocus.current = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
      returnFocus.current?.focus?.();
    };
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      const panel = panelRef.current;
      const target = panel?.querySelector<HTMLElement>('[aria-invalid="true"]') ??
        panel?.querySelector<HTMLElement>("[data-autofocus]") ??
        panel?.querySelector<HTMLElement>(FOCUSABLE);
      target?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open, step, panelRef]);

  return (e) => {
    if (e.key !== "Tab") return;
    const focusable = Array.from(panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };
}

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  className,
  step,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: React.ReactNode;
  children?: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
  /** A dialog that swaps its content names the step here, so focus moves into the new one. */
  step?: string;
}): React.ReactPortal | null {
  const reduce = useReducedMotion();
  const mounted = useMounted();
  const panelRef = React.useRef<HTMLDivElement>(null);
  const trapTab = useModalFocus(open, panelRef, step);
  const titleId = React.useId();
  const descId = React.useId();

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
      return;
    }
    trapTab(e);
  };

  if (!mounted) return null;

  const panelInitial = reduce ? { opacity: 0 } : { opacity: 0, y: 24, scale: 0.97 };
  const panelExit = reduce
    ? { opacity: 0 }
    : { opacity: 0, y: 12, scale: 0.98, transition: { duration: 0.16 } };

  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[80] flex items-end justify-center font-sans text-fg sm:items-center sm:p-6"
          onKeyDown={onKeyDown}
        >
          <motion.div
            key="scrim"
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.18 } }}
            transition={{ duration: 0.25 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/40 backdrop-blur-[3px]"
          />
          <motion.div
            key="panel"
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={description ? descId : undefined}
            initial={panelInitial}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={panelExit}
            transition={{ type: "spring", bounce: 0, duration: 0.38 }}
            className={cx(
              "relative flex max-h-[92dvh] w-full max-w-[26rem] flex-col overflow-hidden rounded-t-[22px] border border-line bg-elevated pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-soft sm:max-h-full sm:rounded-[22px] sm:pb-6",
              className,
            )}
          >
            <div className="min-h-0 overflow-y-auto overscroll-contain px-6 pt-6 pb-1">
              <h2 id={titleId} className="text-[1.0625rem] font-medium tracking-[-0.015em]">
                {title}
              </h2>
              {description && (
                <div id={descId} className="mt-2 text-pretty text-[14px] leading-relaxed text-muted">
                  {description}
                </div>
              )}
              {children && <div className="mt-5">{children}</div>}
            </div>
            {footer && (
              <div className="flex shrink-0 flex-col-reverse gap-2 px-6 pt-5 sm:flex-row sm:justify-end">
                {footer}
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
