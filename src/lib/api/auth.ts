export const SESSION_COOKIE = "research_os_session";

export function apiToken(): string {
  return (process.env.RESEARCH_OS_API_TOKEN || "").trim();
}

export function tokenMatches(candidate: string | null | undefined, token: string): boolean {
  if (!token || !candidate || candidate.length !== token.length) return false;
  let diff = 0;
  for (let i = 0; i < token.length; i++) diff |= candidate.charCodeAt(i) ^ token.charCodeAt(i);
  return diff === 0;
}

const FREE_FAILURES = 5;
const MAX_LOCK_MS = 15 * 60_000;
const signIn = { failures: 0, lockedUntil: 0 };

export function signInRetryAfterMs(now = Date.now()): number {
  return Math.max(0, signIn.lockedUntil - now);
}

export function recordSignIn(ok: boolean, now = Date.now()): void {
  if (ok) { signIn.failures = 0; signIn.lockedUntil = 0; return; }
  signIn.failures += 1;
  const over = signIn.failures - FREE_FAILURES;
  if (over > 0) signIn.lockedUntil = now + Math.min(MAX_LOCK_MS, 1000 * 2 ** (over - 1));
}

export function configuredHosts(): string[] {
  return (process.env.RESEARCH_APP_ALLOWED_HOSTS || "").split(",").map((value) => value.trim().toLowerCase()).filter(Boolean);
}

export function safeNextPath(value: string | null | undefined): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u001f]/.test(value)) return null;
  try {
    return new URL(value, "http://n.invalid").origin === "http://n.invalid" ? value : null;
  } catch {
    return null;
  }
}

export function loginReturnPath(search: string): string {
  const params = new URLSearchParams(search);
  const next = params.get("next");
  params.delete("next");
  params.delete("_rsc");
  const rest = params.toString();
  return safeNextPath(next && rest ? `${next}${next.includes("?") ? "&" : "?"}${rest}` : next) || "/";
}
