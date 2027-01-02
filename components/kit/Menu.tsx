"use client";

import * as React from "react";
import { Menu as BaseMenu } from "@base-ui/react/menu";
import { cx } from "@/lib/ui/cx";
import { Check } from "@/components/kit/icons";
import { Sheet } from "@/components/kit/Sheet";
import { useMediaQuery } from "@/components/kit/useMounted";
import { menuStyles, popupPosition } from "@/components/kit/menuStyles";

type MenuAction = {
  type?: "item";
  label: string;
  icon?: React.ReactNode;
  onSelect: () => void;
  danger?: boolean;
  hint?: string;
  checked?: boolean;
};

export type MenuItem =
  | MenuAction
  | { type: "separator" }
  | { type: "header"; content: React.ReactNode };

type Side = "top" | "bottom";
type Align = "start" | "end";

interface MenuProps {
  label: string;
  items: MenuItem[];
  placement?: `${Side}-${Align}`;
  className?: string;
  panelClassName?: string;
  sheetTitle?: string;
  onOpenChange?: (open: boolean) => void;
  children: (props: { open: boolean; triggerProps: React.ComponentProps<"button"> }) => React.ReactElement;
}

function ItemContent({ item, hintClassName }: { item: MenuAction; hintClassName: string }) {
  return (
    <>
      {item.icon && (
        <span className={cx("grid place-items-center", !item.danger && "text-muted")}>{item.icon}</span>
      )}
      <span className="flex-1">{item.label}</span>
      {item.hint && <span className={cx("font-mono text-muted", hintClassName)}>{item.hint}</span>}
      {item.checked !== undefined && (
        <Check className={cx("transition-opacity duration-150", item.checked ? "opacity-100" : "opacity-0")} />
      )}
    </>
  );
}

function PopupItem({ item }: { item: MenuItem }) {
  if (item.type === "separator") return <BaseMenu.Separator className="mx-2 my-1.5 h-px bg-line" />;
  if (item.type === "header") return <div className="px-3 pb-2 pt-1.5">{item.content}</div>;
  const props = {
    onClick: (e: React.MouseEvent) => {
      e.stopPropagation();
      item.onSelect();
    },
    className: cx(
      menuStyles.row,
      "cursor-pointer select-none items-center",
      item.danger
        ? "text-danger data-highlighted:bg-danger/10"
        : "text-fg data-highlighted:bg-surface",
    ),
    children: <ItemContent item={item} hintClassName="text-[11px]" />,
  };
  return item.checked === undefined
    ? <BaseMenu.Item {...props} />
    : <BaseMenu.CheckboxItem checked={item.checked} closeOnClick {...props} />;
}

function SheetItem({ item, onClose }: { item: MenuItem; onClose: () => void }) {
  if (item.type === "separator") return <div role="separator" className="mx-3 my-1.5 h-px bg-line" />;
  if (item.type === "header") return <div className="px-3 pb-1.5 pt-3">{item.content}</div>;
  return (
    <button
      type="button"
      aria-checked={item.checked}
      role={item.checked === undefined ? undefined : "menuitemcheckbox"}
      onClick={() => {
        onClose();
        item.onSelect();
      }}
      className={cx(
        "flex h-12 w-full cursor-pointer items-center gap-3 rounded-xl px-3 text-left text-[15px] tracking-[-0.01em] transition-colors duration-100",
        item.danger ? "text-danger active:bg-danger/10" : "text-fg active:bg-surface",
      )}
    >
      <ItemContent item={item} hintClassName="text-[12px]" />
    </button>
  );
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
}: MenuProps): React.JSX.Element {
  const [open, setOpenState] = React.useState(false);
  const asSheet = useMediaQuery("(max-width: 639px)") && !!sheetTitle;
  const [side, align] = placement.split("-") as [Side, Align];

  const setOpen = (next: boolean) => {
    setOpenState(next);
    onOpenChange?.(next);
  };

  if (asSheet) {
    return (
      <div className={className}>
        {children({
          open,
          triggerProps: {
            type: "button",
            "aria-haspopup": "dialog",
            "aria-expanded": open,
            onClick: () => setOpen(!open),
          },
        })}
        <Sheet open={open} onClose={() => setOpen(false)} title={sheetTitle}>
          <div className="flex flex-col px-2 pt-1">
            {items.map((item, i) => <SheetItem key={i} item={item} onClose={() => setOpen(false)} />)}
          </div>
        </Sheet>
      </div>
    );
  }

  return (
    <div className={className}>
      <BaseMenu.Root open={open} onOpenChange={setOpen} modal={false}>
        <BaseMenu.Trigger
          onClick={(e) => e.stopPropagation()}
          render={(triggerProps) => children({ open, triggerProps })}
        />
        <BaseMenu.Portal>
          <BaseMenu.Positioner side={side} align={align} {...popupPosition} className="z-[90]">
            <BaseMenu.Popup
              aria-label={label}
              data-focus="within"
              className={cx(
                menuStyles.panel,
                menuStyles.motion,
                "max-h-(--available-height) min-w-[200px] max-w-(--available-width) overflow-y-auto overscroll-contain p-1.5",
                panelClassName,
              )}
            >
              {items.map((item, i) => <PopupItem key={i} item={item} />)}
            </BaseMenu.Popup>
          </BaseMenu.Positioner>
        </BaseMenu.Portal>
      </BaseMenu.Root>
    </div>
  );
}
