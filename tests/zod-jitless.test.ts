import assert from "node:assert/strict";
import { test } from "node:test";

test("the browser start-up file turns off Zod's eval probe, and parsing gives the same results", async () => {
  await import("../src/instrumentation-client");
  const RealFunction = globalThis.Function;
  let probes = 0;
  const { z } = await import("zod");
  globalThis.Function = new Proxy(RealFunction, { construct(target, args) { probes += 1; return Reflect.construct(target, args); } });
  try {
    const schema = z.object({ a: z.number(), b: z.string().default("x") }).strict();
    assert.deepEqual(schema.parse({ a: 1 }), { a: 1, b: "x" });
    assert.equal(schema.safeParse({ a: 1, c: 2 }).success, false);
  } finally {
    globalThis.Function = RealFunction;
  }
  assert.equal(z.config().jitless, true);
  assert.equal(probes, 0);
});
