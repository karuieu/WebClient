import Link from "next/link";
import { LANDING_URL } from "@/app/siteUrl";
import { CipherField } from "@/components/kit/CipherField";
import { SiteFooter } from "@/components/kit/SiteFooter";
import { Logo } from "@/components/kit/Logo";
import { ThemeToggle } from "@/components/kit/ThemeToggle";
import { cx } from "@/lib/ui/cx";

/**
 * `form` is the narrow column for sign-in screens. `system` is the wide, centred
 * page for 404s: ciphertext backdrop and the full site footer.
 */
export function AuthShell({ children, variant = "form" }: { children: React.ReactNode; variant?: "form" | "system" }): React.JSX.Element {
  const system = variant === "system";
  return (
    <div data-auth-shell className="flex min-h-dvh flex-col bg-bg text-fg">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-full focus:bg-inverse focus:px-4 focus:py-2 focus:text-sm focus:text-on-inverse"
      >
        Skip to content
      </a>

      <header className="shell flex h-16 items-center justify-between px-5 md:px-10">
        <Link href={LANDING_URL} aria-label="Karui home" className="rounded-lg">
          <Logo />
        </Link>
        <ThemeToggle />
      </header>

      <main id="main" className="relative grid flex-1 place-items-center px-5 py-14 md:py-20">
        {system && (
          <CipherField className="absolute inset-0 opacity-70 [mask-image:radial-gradient(ellipse_at_center,transparent_20%,black_80%)]" />
        )}
        <div className={cx("w-full", system ? "relative max-w-3xl" : "max-w-[26rem]")}>{children}</div>
      </main>

      {system ? (
        <SiteFooter />
      ) : (
        <footer className="border-t border-line">
          <div className="shell flex h-14 items-center justify-between gap-4 px-5 md:px-10">
            <p className="text-label text-muted">© {new Date().getFullYear()} Karui</p>
            <nav aria-label="Legal" className="flex items-center gap-5">
              <Link href={`${LANDING_URL}/terms`} className="text-label text-muted transition-colors duration-150 hover:text-fg">
                Terms
              </Link>
              <Link href={`${LANDING_URL}/privacy`} className="text-label text-muted transition-colors duration-150 hover:text-fg">
                Privacy
              </Link>
            </nav>
          </div>
        </footer>
      )}
    </div>
  );
}
