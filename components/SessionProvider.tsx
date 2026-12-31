"use client";

import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { afterLoginPath } from "@/lib/account/afterLogin";
import { clearSession, getUser, isSignedIn, restoreKey, updateUser, type User } from "@/lib/account/session";
import { checkSession, getAuthControls, getMe } from "@/lib/account/auth";
import { setSessionRejectedHandler } from "@/lib/core/api";

interface SessionContextType {
  isInitialized: boolean;
  isLoggedIn: boolean;
  user: User | null;
  refreshUser: () => Promise<void>;
  adoptSession: () => Promise<void>;
  sessionExpired: boolean;
  sessionVerified: boolean;
  appPaused: boolean;
}

const SessionContext = createContext<SessionContextType>({
  isInitialized: false,
  isLoggedIn: false,
  user: null,
  refreshUser: async () => {},
  adoptSession: async () => {},
  sessionExpired: false,
  sessionVerified: false,
  appPaused: false,
});

export function useSession(): SessionContextType {
  return useContext(SessionContext);
}

// Redirect auth visitors only after verifying a complete session including the AES key; true while loading or
// redirecting so callers hide the form.
export function useRedirectIfLoggedIn(): boolean {
  const { isInitialized, isLoggedIn, sessionVerified } = useSession();
  const router = useRouter();

  useEffect(() => {
    if (!isInitialized || !sessionVerified || !isLoggedIn) return;
    router.replace(afterLoginPath(window.location.search));
  }, [isInitialized, sessionVerified, isLoggedIn, router]);

  return !isInitialized || !sessionVerified || isLoggedIn;
}

export function SessionProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const [isInitialized, setIsInitialized] = useState(false);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [sessionVerified, setSessionVerified] = useState(false);
  const [appPaused, setAppPaused] = useState(false);
  const sessionLive = useRef(false);

  const endSession = useCallback(async (): Promise<void> => {
    sessionLive.current = false;
    await clearSession().catch(() => {});
    setIsLoggedIn(false);
    setUser(null);
    setSessionExpired(true);
  }, []);

  useEffect(() => {
    setSessionRejectedHandler(() => {
      if (sessionLive.current) void endSession();
    });
    return () => setSessionRejectedHandler(null);
  }, [endSession]);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      // Restore the IndexedDB key before startup; verify the session apart so network outages don't block
      // cached use.
      const signedIn = isSignedIn();
      const storedUser = getUser();
      const hasKey = await restoreKey();
      if (cancelled) return;

      if (signedIn && storedUser && hasKey) {
        setUser(storedUser);
        setIsLoggedIn(true);
        sessionLive.current = true;

        // Clear the session only on confirmed rejection; network failures must not delete the AES key.
        checkSession()
          .then((result) => {
            if (cancelled) return;

            const status = result.status;
            if (status === "ok") {
              updateUser(result.user);
              setUser(result.user);
              return;
            }

            if (status === "rejected") void endSession();
            if (status === "paused") setAppPaused(true);
          })
          .finally(() => {
            if (!cancelled) setSessionVerified(true);
          });
      } else {
        setSessionVerified(true);
      }

      setIsInitialized(true);
    })();

    return () => {
      cancelled = true;
    };
  }, [endSession]);

  useEffect(() => {
    if (!isInitialized || !isLoggedIn) return;

    const refresh = async () => {
      const controls = await getAuthControls().catch(() => null);
      if (!controls) return;
      setAppPaused(!controls.login_enabled);
      if (controls.signed_in !== false) return;
      // A new password replaces the cookie, and this answer may still be about the old one, so ask again.
      const { status } = await checkSession();
      if (status === "rejected" && sessionLive.current) void endSession();
    };
    void refresh();
    const timer = window.setInterval(refresh, 15_000);
    return () => window.clearInterval(timer);
  }, [isInitialized, isLoggedIn, endSession]);

  const refreshUser = useCallback(async (): Promise<void> => {
    const freshUser = await getMe();
    if (freshUser) {
      updateUser(freshUser);
      setUser(freshUser);
    }
  }, []);

  const adoptSession = useCallback(async (): Promise<void> => {
    const hasKey = await restoreKey();
    const storedUser = getUser();
    if (!isSignedIn() || !storedUser || !hasKey) return;
    sessionLive.current = true;
    setUser(storedUser);
    setSessionExpired(false);
    setIsLoggedIn(true);
  }, []);

  return (
    <SessionContext.Provider
      value={{
        isInitialized,
        isLoggedIn,
        user,
        refreshUser,
        adoptSession,
        sessionExpired,
        sessionVerified,
        appPaused,
      }}
    >
      {children}
    </SessionContext.Provider>
  );
}
