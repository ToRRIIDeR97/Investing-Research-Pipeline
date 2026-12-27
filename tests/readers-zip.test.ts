import assert from "node:assert/strict";
import test from "node:test";
import { zipEntries, ZIP_LIMITS } from "@/lib/fundamentals/readers/zip";
import { makeZip } from "./helpers/zip";

test("stored and deflated entries read back", () => {
  const zip = makeZip({ "a.csv": "x;y\n1;2\n", "dir/b.txt": "b".repeat(5000) });
  const entries = zipEntries(zip);
  assert.deepEqual(entries.map((e) => [e.name, e.read().toString()]), [["a.csv", "x;y\n1;2\n"], ["dir/b.txt", "b".repeat(5000)]]);
  assert.equal(zipEntries(makeZip({ "a": "hello" }, { stored: true }))[0].read().toString(), "hello");
});

test("unsafe paths, size caps, counts and junk are refused", () => {
  for (const name of ["../evil", "/etc/passwd", "a\\b", "C:/x"]) assert.throws(() => zipEntries(makeZip({ [name]: "x" })), /unsafe path/);
  assert.throws(() => zipEntries(makeZip({ a: "x".repeat(100) }), { ...ZIP_LIMITS, maxEntryBytes: 10 }), /too large/);
  assert.throws(() => zipEntries(makeZip({ a: "123456", b: "123456" }), { ...ZIP_LIMITS, maxTotalBytes: 10 }), /too large/);
  assert.throws(() => zipEntries(makeZip({ a: "1", b: "2" }), { ...ZIP_LIMITS, maxEntries: 1 }), /too many/);
  assert.throws(() => zipEntries(Buffer.from("not a zip at all, just text")), /Not a ZIP/);
});

test("an entry that unpacks past its declared size is refused", () => {
  const zip = makeZip({ a: "y".repeat(1000) });
  // Understate the size in the central directory.
  const central = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  zip.writeUInt32LE(10, central + 24);
  assert.throws(() => zipEntries(zip)[0].read());
});
