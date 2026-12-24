import assert from "node:assert/strict";
import test from "node:test";
import { decideTombstone, nextTombstones, storeVisibilityError } from "@/lib/maintenance/research-store";
import { sourcePayloadChunks } from "@/lib/research/sources/corpus";

test("AC-5 #95 anything but a confirmed private remote is refused", () => {
  for (const value of ["", "  ", "public", "null", undefined as unknown as null]) assert.ok(storeVisibilityError(value, "origin"), String(value));
  assert.equal(storeVisibilityError("private", "origin"), null);
});
test("AC-5 #98 a first sync on a new machine creates no tombstones, and an edited row survives a remote delete", () => {
  assert.deepEqual(nextTombstones({ previous: {}, base: {}, local: {} }), {});
  assert.deepEqual(nextTombstones({ previous: { x: "h" }, base: {}, local: {} }), { x: "h" });
  assert.equal(decideTombstone({ local: "edited", tomb: "old", base: "old" }), "keep");
});
test("AC-5 #132 chunk boundaries at exactly the chunk size", () => {
  assert.deepEqual(sourcePayloadChunks("z".repeat(18000)).map((chunk) => chunk.char_end), [9000, 18000]);
});
