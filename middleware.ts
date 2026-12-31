import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { LANDING_URL, PRICING_URL } from "@/app/siteUrl";
import { UUID } from "@/app/uuid";
import {
  asksForMax,
  CLI_AUTHORIZE_PATH,
  DESKTOP_AUTHORIZE_PATH,
  LOGIN_FOR_MAX_PATH,
  LOGIN_FOR_UPGRADE_PATH,
  MAX_UPGRADE_PATH,
} from "@/lib/account/afterLogin";
import { API_URL } from "@/lib/core/api";
import { SHARE_ORIGIN } from "@/lib/share/shareLink";

// Match public routes exactly; prefix matching would expose future subroutes without explicit review.
const publicRoutes = [
  "/",
  "/login",
  "/register",
  "/verify-email",
  "/forgot-password",
  "/reset-password",
  "/delete-account",
  CLI_AUTHORIZE_PATH,
  DESKTOP_AUTHORIZE_PATH,
  // MCP sign-in servers fetch this client description without cookies.
  "/oauth/client.json",
  "/gateway-releases.json",
];
const emailedLinkRoutes = new Set(["/verify-email", "/reset-password", "/delete-account"]);

const LANDING_PAGES = new Set(["/security", "/privacy", "/privacy/en", "/terms", "/terms/en"]);

function isPublicRoute(pathname: string): boolean {
  return publicRoutes.includes(pathname);
}

const IS_DEV = process.env.NODE_ENV !== "production";
const RELAY_FILES = new Set(["/mcp-sandbox.html", "/mcp-sandbox.js"]);
const RELAY_ORIGIN = new URL(
  process.env.NEXT_PUBLIC_MCP_SANDBOX_ORIGIN || (IS_DEV ? "http://127.0.0.1:3000" : "https://mcp.karui.eu"),
).origin;
const RELAY_HOST = new URL(RELAY_ORIGIN).hostname;
const SHARE_HOST = new URL(SHARE_ORIGIN).hostname;
const CAP_ENDPOINT = process.env.NEXT_PUBLIC_CAP_ENDPOINT;
// Next builds request.url from its own listen address, not the Host header, so behind a reverse proxy a
// redirect would send visitors to localhost. Dev runs without a proxy and without this variable, where
// request.url is right.
const REDIRECT_BASE = process.env.NEXT_PUBLIC_SITE_URL;

// Scripts run only with this response's nonce and what they load ('strict-dynamic'), so an injected <script>
// or on… attribute doesn't; 'self' is the fallback for browsers without 'strict-dynamic'. Styles stay inline
// because components set style attributes. Cap's proof of work needs wasm, and only development needs eval
// and HMR sockets.
function contentSecurityPolicy(nonce: string, sharedChat: boolean): string {
  const script = ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", "'wasm-unsafe-eval'"];
  if (IS_DEV) script.push("'unsafe-eval'");

  const connect = ["'self'", API_URL];
  if (CAP_ENDPOINT && !sharedChat) connect.push(new URL(CAP_ENDPOINT).origin);
  if (IS_DEV) connect.push("ws:", "wss:");

  const csp = [
    "default-src 'self'",
    `script-src ${script.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src ${connect.join(" ")}`,
    "worker-src 'self' blob:",
    "media-src 'self' blob:",
    "object-src 'none'",
    // Artifact srcdoc previews inherit this policy rather than using frame-src.
    `frame-src ${sharedChat ? "'none'" : RELAY_ORIGIN}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ];
  if (!IS_DEV) csp.push("upgrade-insecure-requests");

  return csp.join("; ");
}

// Next reads the nonce from the request's CSP header and puts it on its own scripts; the root layout reads
// x-nonce.
function withContentSecurityPolicy(request: NextRequest, sharedChat = false): NextResponse {
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  const csp = contentSecurityPolicy(nonce, sharedChat);

  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", csp);

  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

function hostOf(request: NextRequest): string {
  return (request.headers.get("host") ?? "").split(":")[0].toLowerCase();
}

function isSharedChat(pathname: string): boolean {
  return UUID.test(pathname.slice(1));
}

// Someone else's chat gets an origin of its own, where the app's session, key and pages don't exist.
// next.config.ts leads the path of a link to its page on every host, so this is what keeps it off the app's own.
function sharedChatResponse(request: NextRequest): NextResponse<unknown> {
  const response = isSharedChat(request.nextUrl.pathname)
    ? withContentSecurityPolicy(request, true)
    : new NextResponse(null, { status: 404 });
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

function loginPathFor(request: NextRequest): string {
  if (request.nextUrl.pathname !== "/upgrade") return "/login";
  return asksForMax(request.nextUrl.searchParams) ? LOGIN_FOR_MAX_PATH : LOGIN_FOR_UPGRADE_PATH;
}

export function middleware(request: NextRequest): NextResponse<unknown> {
  const { pathname } = request.nextUrl;
  const baseUrl = REDIRECT_BASE || request.url;

  // The connector relay has a relaxed connect-src (next.config.ts), so it must never be served on the app's
  // own origin: there it would hand any injected script an open channel out.
  if (RELAY_FILES.has(pathname)) {
    return hostOf(request) === RELAY_HOST ? NextResponse.next() : new NextResponse(null, { status: 404 });
  }

  if (hostOf(request) === SHARE_HOST) return sharedChatResponse(request);
  if (isSharedChat(pathname) || pathname === "/shared" || pathname.startsWith("/shared/")) {
    return new NextResponse(null, { status: 404 });
  }

  if (LANDING_PAGES.has(pathname)) return NextResponse.redirect(`${LANDING_URL}${pathname}`, 308);

  if (pathname === "/plans") {
    if (request.nextUrl.searchParams.get("success") !== "true") {
      return NextResponse.redirect(PRICING_URL, 307);
    }
    const planPath = asksForMax(request.nextUrl.searchParams) ? MAX_UPGRADE_PATH : "/upgrade";
    const purchase = new URL(planPath, baseUrl);
    purchase.searchParams.set("success", "true");
    return NextResponse.redirect(purchase, 307);
  }

  // Reject legacy query tokens before Next.js can serialize them into HTML or RSC payloads.
  if (emailedLinkRoutes.has(pathname) && request.nextUrl.searchParams.has("token")) {
    const cleanUrl = new URL(pathname, baseUrl);
    cleanUrl.search = request.nextUrl.search;
    cleanUrl.searchParams.delete("token");
    const response = NextResponse.redirect(cleanUrl, 308);
    response.headers.set("Cache-Control", "private, no-cache, no-store, max-age=0, must-revalidate");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  }

  // A cookie-only middleware must not redirect signed-in auth visitors: the client also needs the IndexedDB
  // AES key. SessionProvider makes that redirect with the same full-session check as AppLayout.
  const isLoggedIn = request.cookies.has("karui_signed_in");

  let response: NextResponse;
  if (pathname === "/") {
    response = NextResponse.redirect(isLoggedIn ? new URL("/new", baseUrl) : LANDING_URL);
  } else if (!isLoggedIn && !isPublicRoute(pathname)) {
    response = NextResponse.redirect(new URL(loginPathFor(request), baseUrl));
  } else {
    response = withContentSecurityPolicy(request);
  }

  // The token cookie from before the HttpOnly session is readable by script; drop it wherever it's left.
  if (request.cookies.has("karui_token")) response.cookies.delete("karui_token");
  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|robots\\.txt|sitemap\\.xml|manifest\\.webmanifest|opengraph-image|icon\\.svg|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$|api/).*)",
  ],
};
