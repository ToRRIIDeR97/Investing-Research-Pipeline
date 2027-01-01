"use client";
import { useCallback, useEffect, useState } from "react";

export type Loaded<T> = { status: "loading" } | { status: "ready"; data: T } | { status: "failed"; message: string; retry: boolean };

export function useJson<T>(url: string | null): [Loaded<T>, () => void] {
  const [state, setState] = useState<{ key: string; value: Loaded<T> }>({ key: "", value: { status: "loading" } }), [attempt, setAttempt] = useState(0);
  const key = `${url}|${attempt}`;
  useEffect(() => {
    if (!url) return;
    const abort = new AbortController();
    fetch(url, { signal: abort.signal }).then(async (response) => {
      const body = await response.json().catch(() => null);
      setState({ key, value: response.ok ? { status: "ready", data: body as T } : { status: "failed", message: body?.error ?? "The figures couldn’t be loaded.", retry: response.status >= 500 } });
    }).catch((error) => { if (error?.name !== "AbortError") setState({ key, value: { status: "failed", message: "The figures couldn’t be loaded.", retry: true } }); });
    return () => abort.abort();
  }, [url, key]);
  return [state.key === key ? state.value : { status: "loading" }, useCallback(() => setAttempt((n) => n + 1), [])];
}
