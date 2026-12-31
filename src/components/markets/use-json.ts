"use client";
import { useCallback, useEffect, useState } from "react";

export async function readReply<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : "The request failed.");
  return body as T;
}

export const send = <T,>(url: string, method: string, body?: unknown) =>
  fetch(url, { method, ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) }).then((r) => readReply<T>(r));

/** Loads a GET endpoint; a null url waits. The last answer stays on screen while a new one loads. */
export function useJson<T>(url: string | null): { data: T | null; error: string | null; loading: boolean; reload: () => void } {
  const [state, setState] = useState<{ url: string | null; data: T | null; error: string | null }>({ url: null, data: null, error: null });
  const [turn, setTurn] = useState(0);
  const [loading, setLoading] = useState(Boolean(url));
  useEffect(() => {
    if (!url) { setLoading(false); return; }
    const stop = new AbortController();
    setLoading(true);
    fetch(url, { signal: stop.signal }).then((r) => readReply<T>(r))
      .then((data) => { setState({ url, data, error: null }); setLoading(false); })
      .catch((e: Error) => { if (!stop.signal.aborted) { setState({ url, data: null, error: e.message }); setLoading(false); } });
    return () => stop.abort();
  }, [url, turn]);
  const reload = useCallback(() => setTurn((t) => t + 1), []);
  const current = state.url === url;
  return { data: current ? state.data : null, error: current ? state.error : null, loading: loading || (Boolean(url) && !current), reload };
}
