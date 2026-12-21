import { cx } from "@/lib/ui/cx";

export function Cross({ className }: { className?: string }): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 11 11"
      aria-hidden="true"
      className={cx("pointer-events-none absolute z-10 size-[11px] text-line-strong", className)}
    >
      <path d="M5.5 0v11M0 5.5h11" stroke="currentColor" strokeWidth="1" />
    </svg>
  );
}

type LabelProps = { index?: string; children: React.ReactNode; className?: string };

export function Label({ index, children, className }: LabelProps): React.JSX.Element {
  return (
    <p className={cx("text-label flex items-center gap-2 text-muted", className)}>
      {index && <span className="text-fg">{index}</span>}
      <span>{children}</span>
    </p>
  );
}
