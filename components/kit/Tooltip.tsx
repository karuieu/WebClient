import { cx } from "@/lib/ui/cx";
import { Kbd, type Keys } from "@/components/kit/Shortcut";

// Pure CSS: hover variants only fire on devices that hover, so touch screens never see it.
export function Tooltip({
  label,
  keys,
  align = "start",
  className,
  children,
}: {
  label?: string;
  keys?: Keys;
  align?: "start" | "center" | "end";
  className?: string;
  children: React.ReactNode;
}): React.JSX.Element {
  let alignClass = "left-1/2 -translate-x-1/2";
  if (align === "start") alignClass = "left-0";
  else if (align === "end") alignClass = "right-0";
  return (
    <span className={cx("group/tip relative inline-flex", className)}>
      {children}
      {(label || keys) && (
        <span
          aria-hidden="true"
          className={cx(
            "pointer-events-none absolute top-full z-50 mt-2 flex items-center gap-2 whitespace-nowrap rounded-lg border border-line bg-elevated px-2.5 py-1.5 text-[12px] tracking-[-0.01em] text-fg shadow-soft",
            "opacity-0 transition-opacity duration-150 group-hover/tip:opacity-100 group-hover/tip:delay-500 group-active/tip:opacity-0 group-has-[:focus-visible]/tip:opacity-100",
            alignClass,
          )}
        >
          {label}
          {keys && <Kbd keys={keys} className={label ? "text-muted" : "text-fg"} />}
        </span>
      )}
    </span>
  );
}
