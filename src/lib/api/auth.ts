// Single-operator API token (#8). Imported by the request proxy (src/proxy.ts).
export const SESSION_COOKIE = "research_os_session";

export function apiToken(): string {
  return (process.env.RESEARCH_OS_API_TOKEN || "").trim();
}

// Compares without stopping at the first differing character, so timing doesn't reveal a prefix.
export function tokenMatches(candidate: string | null | undefined, token: string): boolean {
  if (!token || !candidate || candidate.length !== token.length) return false;
  let diff = 0;
  for (let i = 0; i < token.length; i++) diff |= candidate.charCodeAt(i) ^ token.charCodeAt(i);
  return diff === 0;
}

// Sign-in throttle for POST /api/session. One operator means one shared counter: after FREE_FAILURES wrong tokens
// each further one locks sign-in for twice as long as the last (1 s, 2 s, 4 s ... up to MAX_LOCK_MS), so guessing
// a long token is hopeless while a mistyped one costs nothing. A correct token resets it. Per process, in memory.
const FREE_FAILURES = 5;
const MAX_LOCK_MS = 15 * 60_000;
const signIn = { failures: 0, lockedUntil: 0 };

/** Milliseconds until another sign-in attempt is accepted; 0 when one may be made now. */
export function signInRetryAfterMs(now = Date.now()): number {
  return Math.max(0, signIn.lockedUntil - now);
}

/** Records one sign-in attempt's outcome. */
export function recordSignIn(ok: boolean, now = Date.now()): void {
  if (ok) { signIn.failures = 0; signIn.lockedUntil = 0; return; }
  signIn.failures += 1;
  const over = signIn.failures - FREE_FAILURES;
  if (over > 0) signIn.lockedUntil = now + Math.min(MAX_LOCK_MS, 1000 * 2 ** (over - 1));
}

// Host names added in RESEARCH_APP_ALLOWED_HOSTS, lower-cased: a configured deployment.
export function configuredHosts(): string[] {
  return (process.env.RESEARCH_APP_ALLOWED_HOSTS || "").split(",").map((value) => value.trim().toLowerCase()).filter(Boolean);
}

// The page to return to after sign-in: only a same-origin path ("/x", never "//x", "/\x" or a URL).
export function safeNextPath(value: string | null | undefined): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u001f]/.test(value)) return null;
  try {
    return new URL(value, "http://n.invalid").origin === "http://n.invalid" ? value : null;
  } catch {
    return null;
  }
}

// Where /login sends the browser after sign-in. A client-side navigation reaches /login through a
// redirect in which Next decodes the `next` value, so its own query params arrive beside it; they
// are put back (without Next's `_rsc` key) before the result is checked.
export function loginReturnPath(search: string): string {
  const params = new URLSearchParams(search);
  const next = params.get("next");
  params.delete("next");
  params.delete("_rsc");
  const rest = params.toString();
  return safeNextPath(next && rest ? `${next}${next.includes("?") ? "&" : "?"}${rest}` : next) || "/";
}
