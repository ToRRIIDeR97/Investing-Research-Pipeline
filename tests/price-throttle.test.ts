import assert from "node:assert/strict";
import test from "node:test";
import { retryThrottled } from "../src/lib/market-data/price-history";

const replies = (...items: Response[]) => { const calls = { n: 0 }; return { calls, request: async () => items[calls.n++] }; };
const status = (code: number, headers?: Record<string, string>) => new Response("x", { status: code, headers });

test("a throttled price request is retried after a pause and then gives up", async () => {
  const waits: number[] = [], wait = async (ms: number) => { waits.push(ms); };
  const once = replies(status(429), status(200));
  assert.equal((await retryThrottled(once.request, wait)).status, 200);
  assert.deepEqual(waits, [1_000]);
  const always = replies(status(429), status(429, { "retry-after": "4" }), status(429), status(429), status(429));
  assert.equal((await retryThrottled(always.request, wait)).status, 429);
  assert.deepEqual(waits, [1_000, 1_000, 4_000, 4_000, 6_000]);
  assert.equal(always.calls.n, 5);
  for (const reply of [status(503), status(429, { "retry-after": "60" })]) { const one = replies(reply); await retryThrottled(one.request, wait); assert.equal(one.calls.n, 1); }
});
