export async function call<T>(url: string, init?: { method: string; body?: unknown; signal?: AbortSignal }): Promise<T> {
  const response = await fetch(url, {
    cache: "no-store", method: init?.method ?? "GET", signal: init?.signal,
    ...(init?.body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(init.body) } : {}),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw new Error(body?.error ?? "That didn’t work just now. Try again.");
  return body as T;
}
