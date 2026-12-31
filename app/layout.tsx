import type { Metadata } from "next";
import { headers } from "next/headers";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { SessionProvider } from "@/components/SessionProvider";
import { ToastProvider } from "@/components/Toast";
import { MotionProvider } from "@/components/motion";
import { PythonSetup } from "@/components/PythonSetup";
import { themeScript } from "@/lib/ui/themeScript";
import { SITE_URL } from "@/app/siteUrl";
import "@/app/globals.css";
import "@/app/kit.css";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  robots: { index: false, follow: true },
  title: "Karui · Private AI",
  description:
    "Multi-model AI chat where everything stored is encrypted in your browser. The server only ever holds ciphertext. Honest about the one moment it can't be: inference.",
  openGraph: {
    type: "website",
    siteName: "Karui",
    url: SITE_URL,
    title: "Karui · Talk to AI. Tell us nothing.",
    description:
      "A private, multi-model AI workspace. Everything we store is sealed on your device first, and we say plainly what happens at inference.",
    // Leave images to app/opengraph-image.tsx; a manual URL would override the generated file.
  },
  twitter: {
    card: "summary_large_image",
    title: "Karui · Talk to AI. Tell us nothing.",
    description:
      "A private, multi-model AI workspace. Everything we store is sealed on your device first, and we say plainly what happens at inference.",
  },
};

interface RootLayoutProps {
  children: React.ReactNode;
}

export default async function RootLayout({ children }: RootLayoutProps): Promise<React.JSX.Element> {
  // The per-request nonce from middleware.ts; reading headers renders every page per request, which the nonce
  // needs.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`} suppressHydrationWarning>
      <head>
        <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: themeScript }} />
        <noscript
          dangerouslySetInnerHTML={{
            __html:
              `<style>[data-motion-effect]{opacity:1!important;filter:none!important;transform:none!important}</style>`,
          }}
        />
      </head>
      <body className="antialiased">
        <PythonSetup>
          <MotionProvider>
            <SessionProvider>
              <ToastProvider>
                {children}
              </ToastProvider>
            </SessionProvider>
          </MotionProvider>
        </PythonSetup>
      </body>
    </html>
  );
}
