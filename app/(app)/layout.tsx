"use client";

import { PLAN_NAMES, planOf } from "@/lib/account/plan";
import { Suspense, useEffect, useRef, useState } from "react";
import { PRICING_URL } from "@/app/siteUrl";
import { usePathname, useRouter } from "next/navigation";
import { useSession } from "@/components/SessionProvider";
import { useToast } from "@/components/Toast";
import { logout } from "@/lib/account/auth";
import { setSettingsUrl, settingsHref } from "@/lib/ui/settingsOverlay";
import { useAnnouncement } from "@/lib/ui/announcement";
import { AnnouncementBanner } from "@/components/app/AnnouncementBanner";
import { MemoryBanner } from "@/components/wired/MemoryBanner";
import { AppShell } from "@/components/app/AppShell";
import { LibraryContext, useLibrary } from "@/components/wired/useLibrary";
import { SettingsOverlay } from "@/components/wired/Settings";
import { WORKSPACE_NAME, WORKSPACE_PATH } from "@/components/wired/Workspace";
import { SearchHost } from "@/components/wired/SearchHost";
import { GatewayConsentHost } from "@/components/app/GatewayConsentHost";
import { ToolApprovalHost } from "@/components/app/ToolApprovalHost";
import { ConfirmIdentityHost } from "@/components/wired/ConfirmIdentityHost";
import { AuthShell } from "@/components/auth/AuthShell";
import { StatusView } from "@/components/auth/StatusView";

function Shell({ children }: { children: React.ReactNode }): React.JSX.Element {
  const pathname = usePathname();
  const { user } = useSession();
  const library = useLibrary();
  const { announcement, open: announcementOpen, dismiss: dismissAnnouncement } = useAnnouncement();
  const [searchOpen, setSearchOpen] = useState(false);
  const plan = planOf(user?.tier);
  const isFree = plan === "free";

  return (
    <>
      <AppShell
        banner={
          <>
            {announcement && (
              <AnnouncementBanner
                announcement={announcement}
                open={announcementOpen}
                onDismiss={dismissAnnouncement}
              />
            )}
            <MemoryBanner waiting={announcementOpen} />
          </>
        }
        sidebar={{
          chats: library.chats,
          starredProjects: library.starredProjects,
          loading: library.loading,
          error: library.error,
          onRetry: library.retry,
          active: library.active,
          workspace: { label: WORKSPACE_NAME, href: WORKSPACE_PATH },
          user: {
            name: user?.display_name || null,
            email: user?.email ?? "",
            plan: `${PLAN_NAMES[plan]} plan`,
            isFree,
          },
          ...library.actions,
          onOpenSettings: () => {
            const href = settingsHref(pathname, "general", new URLSearchParams(window.location.search));
            setSettingsUrl(href, "push");
          },
          onOpenSearch: () => setSearchOpen(true),
          onUpgrade: () => window.location.assign(PRICING_URL),
          onLogout: logout,
        }}
      >
        <LibraryContext.Provider
          value={{
            chats: library.chats,
            raw: library.raw,
            loading: library.loading,
            actions: library.actions,
          }}
        >
          {children}
        </LibraryContext.Provider>
      </AppShell>
      {library.dialogs}
      <SearchHost
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        chats={library.raw.chats}
        projects={library.raw.projects}
      />
    </>
  );
}

export default function AppLayout({ children }: { children: React.ReactNode }): React.JSX.Element | null {
  const { isInitialized, isLoggedIn, sessionExpired, appPaused } = useSession();
  const router = useRouter();
  const { showError } = useToast();
  const expiryAnnounced = useRef(false);

  useEffect(() => {
    if (!sessionExpired || expiryAnnounced.current) return;
    expiryAnnounced.current = true;
    showError("Your session has expired. Please sign in again.");
  }, [sessionExpired, showError]);

  useEffect(() => {
    if (!isInitialized) return;
    if (appPaused) return;
    if (!isLoggedIn) router.replace("/login");
  }, [isInitialized, isLoggedIn, appPaused, router]);

  if (!isInitialized || !isLoggedIn) return null;

  if (appPaused) {
    return (
      <AuthShell>
        <StatusView
          state="error"
          title="Karui is paused."
          text="The app is temporarily unavailable. Please try again later."
        />
      </AuthShell>
    );
  }

  return (
    <>
      <Shell>{children}</Shell>
      <Suspense fallback={null}>
        <SettingsOverlay />
      </Suspense>
      <ToolApprovalHost />
      <GatewayConsentHost />
      <ConfirmIdentityHost />
    </>
  );
}
