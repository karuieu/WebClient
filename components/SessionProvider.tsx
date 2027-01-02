"use client";

import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { afterLoginPath } from "@/lib/account/afterLogin";
import { clearSession, getUser, isSignedIn, restoreKey, updateUser, type User } from "@/lib/account/session";
import { checkSession, getMe } from "@/lib/account/auth";
import { setSessionRejectedHandler } from "@/lib/core/api";
import { useAuthControls } from "@/components/auth/useAuthControls";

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

// True while loading or redirecting, so callers hide the form. Redirects only a verified session with its AES key.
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
  const controls = useAuthControls(isInitialized && isLoggedIn);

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
      // The key comes first and the session is verified apart, so a network outage doesn't block cached use.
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
    if (!isInitialized || !isLoggedIn || !controls) return;
    setAppPaused(!controls.login_enabled);
    if (controls.signed_in !== false) return;
    // A new password replaces the cookie, and this answer may still be about the old one, so ask again.
    void checkSession().then(({ status }) => {
      if (status === "rejected" && sessionLive.current) void endSession();
    });
  }, [controls, isInitialized, isLoggedIn, endSession]);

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
