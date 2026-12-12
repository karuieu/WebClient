"use client";

import * as React from "react";
import { LIGHT_QUERY, THEME_STORAGE_KEY as STORAGE_KEY } from "@/lib/ui/themeScript";

export { themeScript } from "@/lib/ui/themeScript";

export type Theme = "light" | "dark";
export type ThemePreference = Theme | "system";

export function readTheme(): Theme {
  if (typeof document === "undefined") return "dark";
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function readStored(): ThemePreference {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return v === "light" || v === "system" ? v : "dark";
  } catch {
    return "dark";
  }
}

function systemTheme(): Theme {
  return window.matchMedia(LIGHT_QUERY).matches ? "light" : "dark";
}

export function useTheme(): {
  theme: Theme;
  setTheme: (next: Theme) => void;
  preference: ThemePreference;
  setPreference: (next: ThemePreference) => void;
} {
  const [theme, setThemeState] = React.useState<Theme>("dark");
  const [preference, setPreferenceState] = React.useState<ThemePreference>("dark");

  React.useEffect(() => {
    setThemeState(readTheme());
    setPreferenceState(readStored());
    const mo = new MutationObserver(() => {
      setThemeState(readTheme());
      setPreferenceState(readStored());
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

    const mq = window.matchMedia(LIGHT_QUERY);
    const onSystem = (e: MediaQueryListEvent) => {
      if (readStored() === "system") document.documentElement.classList.toggle("dark", !e.matches);
    };
    mq.addEventListener("change", onSystem);
    return () => {
      mo.disconnect();
      mq.removeEventListener("change", onSystem);
    };
  }, []);

  const setPreference = React.useCallback((next: ThemePreference) => {
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {}
    const resolved = next === "system" ? systemTheme() : next;
    document.documentElement.classList.toggle("dark", resolved === "dark");
    setPreferenceState(next);
    setThemeState(resolved);
  }, []);

  const setTheme = React.useCallback((next: Theme) => setPreference(next), [setPreference]);

  return { theme, setTheme, preference, setPreference };
}
