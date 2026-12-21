"use client";

import * as React from "react";
import { createPortal } from "react-dom";

const Slot = React.createContext<HTMLElement | null>(null);

export const PageActionsSlot = Slot.Provider;

export const PAGE_ACTION = "min-w-32";

export function PageActions({ children }: { children: React.ReactNode }): React.ReactPortal | null {
  const slot = React.useContext(Slot);
  return slot ? createPortal(children, slot) : null;
}
