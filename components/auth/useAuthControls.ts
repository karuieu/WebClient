"use client";

import { useSyncExternalStore } from "react";
import { getAuthControls, type AuthControls } from "@/lib/account/auth";

const POLL_MS = 15_000;
const listeners = new Set<() => void>();
let snapshot: AuthControls | null = null;
let timer: number | undefined;
let live = false;

function emit(): void {
  listeners.forEach((listener) => listener());
}

function refresh(): void {
  getAuthControls().then(
    (next) => {
      if (!live) return;
      snapshot = next;
      emit();
    },
    () => {},
  );
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    live = true;
    refresh();
    timer = window.setInterval(refresh, POLL_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      live = false;
      snapshot = null;
      if (timer !== undefined) window.clearInterval(timer);
      timer = undefined;
    }
  };
}

function getSnapshot(): AuthControls | null {
  return snapshot;
}

function getServerSnapshot(): AuthControls | null {
  return null;
}

const idleSubscribe = () => () => {};

export function useAuthControls(enabled = true): AuthControls | null {
  return useSyncExternalStore(
    enabled ? subscribe : idleSubscribe,
    enabled ? getSnapshot : getServerSnapshot,
    getServerSnapshot,
  );
}
