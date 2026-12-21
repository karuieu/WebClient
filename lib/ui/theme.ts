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
    const value = localStorage.getItem(STORAGE_KEY);
    return value === "light" || value === "system" ? value : "dark";
  } catch {
    return "dark";
  }
}

function systemTheme(): Theme {
  return window.matchMedia(LIGHT_QUERY).matches ? "light" : "dark";
}

interface ThemeState {
  theme: Theme;
  setTheme: (next: Theme) => void;
  preference: ThemePreference;
  setPreference: (next: ThemePreference) => void;
}

export function useTheme(): ThemeState {
  const [theme, setThemeState] = React.useState<Theme>("dark");
  const [preference, setPreferenceState] = React.useState<ThemePreference>("dark");

  React.useEffect(() => {
    setThemeState(readTheme());
    setPreferenceState(readStored());

    const observer = new MutationObserver(() => {
      setThemeState(readTheme());
      setPreferenceState(readStored());
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

    const query = window.matchMedia(LIGHT_QUERY);
    const onSystem = (event: MediaQueryListEvent) => {
      if (readStored() === "system") {
        document.documentElement.classList.toggle("dark", !event.matches);
      }
    };
    query.addEventListener("change", onSystem);
    return () => {
      observer.disconnect();
      query.removeEventListener("change", onSystem);
    };
  }, []);

  const setPreference = React.useCallback((next: ThemePreference) => {
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
    }
    const resolved = next === "system" ? systemTheme() : next;
    document.documentElement.classList.toggle("dark", resolved === "dark");
    setPreferenceState(next);
    setThemeState(resolved);
  }, []);

  const setTheme = React.useCallback((next: Theme) => setPreference(next), [setPreference]);

  return { theme, setTheme, preference, setPreference };
}
