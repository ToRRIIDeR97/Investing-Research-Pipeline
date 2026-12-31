import { NextResponse, type NextRequest } from "next/server";
import { apiToken, configuredHosts, SESSION_COOKIE, tokenMatches } from "@/lib/api/auth";

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const SESSION_PATH = "/api/session";
export const MAX_API_BODY_BYTES = 1024 * 1024;
const UPLOAD_PATH = /^\/api\/research-runs\/[^/]+\/sources\/ingest$/;
/** An annual report added by the user: a larger body than other routes take, on this path only. */
const REPORT_PATH = /^\/api\/fundamentals\/[^/]+\/documents$/;
const MAX_REPORT_BODY_BYTES = 41 * 1024 * 1024;

function hostAllowed(host: string): boolean {
  let hostname: string;
  try {
    hostname = new URL(`http://${host}`).hostname;
  } catch {
    return false;
  }
  return [...LOCAL_HOSTS, ...configuredHosts()].includes(hostname);
}

function authenticated(request: NextRequest, token: string): boolean {
  const bearer = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  return tokenMatches(bearer, token) || tokenMatches(request.cookies.get(SESSION_COOKIE)?.value, token);
}

export function proxy(request: NextRequest) {
  const host = request.headers.get("host") || "";
  if (!hostAllowed(host)) return NextResponse.json({ error: "Host not allowed" }, { status: 403 });
  const { pathname } = request.nextUrl;
  const isApi = pathname === "/api" || pathname.startsWith("/api/");
  if (isApi && !SAFE_METHODS.has(request.method)) {
    const site = request.headers.get("sec-fetch-site");
    const origin = request.headers.get("origin");
    if (!(site === "same-origin" || site === "none" || origin === `${request.nextUrl.protocol}//${host}`)) {
      return NextResponse.json({ error: "Cross-site request refused" }, { status: 403 });
    }
    const declared = request.headers.get("content-length");
    if (!UPLOAD_PATH.test(pathname)) {
      if (declared === null && request.headers.has("transfer-encoding")) {
        return NextResponse.json({ error: "Request body needs a Content-Length", code: "LENGTH_REQUIRED" }, { status: 411 });
      }
      if (Number(declared || 0) > (REPORT_PATH.test(pathname) ? MAX_REPORT_BODY_BYTES : MAX_API_BODY_BYTES)) {
        return NextResponse.json({ error: "Request body is too large", code: "BODY_TOO_LARGE" }, { status: 413 });
      }
    }
  }
  const token = apiToken();
  if (!token || pathname === SESSION_PATH || pathname === "/login" || authenticated(request, token)) return NextResponse.next();
  if (isApi) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  const back = request.nextUrl.clone();
  back.searchParams.delete("_rsc");
  const login = request.nextUrl.clone();
  login.pathname = "/login";
  login.search = "";
  login.searchParams.set("next", back.pathname + back.search);
  return NextResponse.rewrite(login);
}

export const config = {
  matcher: ["/api/:path*", "/((?!_next/|.*\\.(?:ico|png|jpe?g|gif|svg|webp|css|m?js|map|json|html|txt|xml|woff2?|ttf)$).*)"],
};
