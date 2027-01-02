/**
 * Shares a page's GETs: two components asking for the same URL at once make one request, and a request started when a
 * link is pressed is the one its page then reads. An answer is shared only for SHARE_MS after it was asked for, and never
 * across a write: any POST, PUT, PATCH or DELETE drops everything asked for before it finished. Polls that follow a run
 * call fetch themselves.
 */
export type ApiReply = { ok: boolean; status: number; body: any };
type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
export const SHARE_MS = 1000;

/** POSTs that only look something up, so they change nothing a shared read shows. */
const LOOKUPS = new Set(["/api/company-profiles", "/api/alerts/check"]);

export function createApiReads(fetcher: Fetcher, now: () => number = Date.now) {
  const asked = new Map<string, { at: number; reply: Promise<ApiReply> }>();
  let writing = 0;

  function read(url: string): Promise<ApiReply> {
    const last = asked.get(url);
    if (last && !writing && now() - last.at <= SHARE_MS) return last.reply;
    const reply = fetcher(url).then(async (response) => ({ ok: response.ok, status: response.status,
      body: response.ok ? await response.json() : await response.json().catch(() => null) }));
    const entry = { at: now(), reply };
    asked.set(url, entry);
    const drop = () => { if (asked.get(url) === entry) asked.delete(url); };
    reply.then((r) => { if (r.ok) setTimeout(drop, SHARE_MS); else drop(); }, drop);
    return reply;
  }

  /** Runs a fetch, and forgets shared answers around it when it is a write. */
  function watch(input: RequestInfo | URL, init: RequestInit | undefined, run: () => Promise<Response>): Promise<Response> {
    const method = (init?.method ?? (typeof Request !== "undefined" && input instanceof Request ? input.method : "GET")).toUpperCase();
    const path = String(typeof Request !== "undefined" && input instanceof Request ? input.url : input).split("?")[0];
    if (method === "GET" || method === "HEAD" || LOOKUPS.has(path)) return run();
    writing++;
    asked.clear();
    const done = () => { writing--; asked.clear(); };
    const reply = run();
    reply.then(done, done);
    return reply;
  }

  /** Asks ahead of time; the page that needs the answer reports any failure. */
  const warm = (urls: readonly string[]) => { for (const url of urls) read(url).catch(() => undefined); };

  return { read, warm, watch };
}

const reads = createApiReads((url, init) => fetch(url, init));

// Writes are made in many components; watching fetch here is what stops any of them leaving an older answer shared.
if (typeof window !== "undefined") {
  const plain = window.fetch.bind(window);
  window.fetch = (input, init) => reads.watch(input, init, () => plain(input, init));
}

export const readApi = reads.read;
export const warmApi = reads.warm;
