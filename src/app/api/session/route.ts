import { NextRequest, NextResponse } from "next/server";
import { apiToken, configuredHosts, recordSignIn, SESSION_COOKIE, signInRetryAfterMs, tokenMatches } from "@/lib/api/auth";

const MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

function servedOverHttps(request: NextRequest): boolean {
  const forwarded = request.headers.get("x-forwarded-proto");
  if (!forwarded) return request.nextUrl.protocol === "https:";
  if (forwarded.split(",")[0].trim().toLowerCase() !== "https") return false;
  let hostname = "";
  try {
    hostname = new URL(`http://${request.headers.get("host") || ""}`).hostname;
  } catch {
    return false;
  }
  return configuredHosts().includes(hostname);
}

export async function POST(request: NextRequest) {
  const token = apiToken();
  if (!token) return NextResponse.json({ authenticated: true, required: false });
  const waitMs = signInRetryAfterMs();
  if (waitMs > 0) {
    const seconds = Math.ceil(waitMs / 1000);
    return NextResponse.json({ error: `Too many wrong tokens. Try again in ${seconds} s.` },
      { status: 429, headers: { "Retry-After": String(seconds) } });
  }
  const body = await request.json().catch(() => null) as { token?: unknown } | null;
  const candidate = typeof body?.token === "string" ? body.token.trim() : "";
  const ok = tokenMatches(candidate, token);
  recordSignIn(ok);
  if (!ok) return NextResponse.json({ error: "Invalid token" }, { status: 401 });
  const response = NextResponse.json({ authenticated: true, required: true });
  response.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true, sameSite: "strict", path: "/", maxAge: MAX_AGE_SECONDS,
    secure: servedOverHttps(request),
  });
  return response;
}

export async function DELETE() {
  const response = NextResponse.json({ authenticated: false });
  response.cookies.set(SESSION_COOKIE, "", { httpOnly: true, sameSite: "strict", path: "/", maxAge: 0 });
  return response;
}
