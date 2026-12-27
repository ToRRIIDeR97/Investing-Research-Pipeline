// Fetching from exchange sites: the app's own User-Agent, one request at a time per host with a pause between them.
// A refusal stays a refusal; nothing here works around a challenge, a terms page or a block.
import { readCapped } from "@/lib/net";
import { READER_USER_AGENT } from "./index";

const PAUSE_MS = 3_000;

const queues = new Map<string, Promise<unknown>>();

export type PoliteDeps = { fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>; pauseMs?: number };

export async function politeBytes(url: string, deps: PoliteDeps = {}, { maxBytes = 40_000_000, timeoutMs = 60_000 } = {}): Promise<Uint8Array> {
  const host = new URL(url).hostname;
  const run = async () => {
    const response = await (deps.fetchImpl ?? fetch)(url, {
      headers: { "User-Agent": READER_USER_AGENT, Accept: "*/*" }, redirect: "error", signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) { await response.body?.cancel().catch(() => undefined); throw new Error(`${host} answered ${response.status}`); }
    return readCapped(response, maxBytes);
  };
  const before = queues.get(host) ?? Promise.resolve();
  const current = before.catch(() => undefined).then(run);
  // The next request to this host waits for this one and then for the pause.
  const pause = deps.pauseMs ?? (deps.fetchImpl ? 0 : PAUSE_MS);
  queues.set(host, current.catch(() => undefined).then(() => (pause ? new Promise((done) => setTimeout(done, pause)) : undefined)));
  return current;
}
