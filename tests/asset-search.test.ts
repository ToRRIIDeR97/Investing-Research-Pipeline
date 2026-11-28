import assert from "node:assert/strict";
import test from "node:test";
import { assetSearchLabel, isSearchShortcut, matchAssets } from "../src/lib/ui/asset-search";

const assets = [
  { id: "1", canonical_name: "Apple Inc.", slug: "apple", symbols: ["AAPL"] },
  { id: "2", canonical_name: "Pineapple Holdings", slug: "pine", symbols: [] },
  { id: "3", canonical_name: "SoFi Technologies", slug: "sofi", symbols: ["SOFI"] },
  { id: "4", canonical_name: "Berkshire Hathaway", slug: "brk.b" },
];

test("the header search finds a company by its listing symbol and ranks exact codes first", () => {
  assert.deepEqual(matchAssets(assets, "aapl").map((a) => a.id), ["1"]);
  assert.deepEqual(matchAssets(assets, "  SOFI ").map((a) => a.id), ["3"]);
  assert.deepEqual(matchAssets(assets, "apple").map((a) => a.id), ["1", "2"], "exact slug, then substring");
  assert.deepEqual(matchAssets(assets, "pine").map((a) => a.id), ["2"]);
  assert.deepEqual(matchAssets(assets, "brk.b").map((a) => a.id), ["4"]);
  assert.deepEqual(matchAssets(assets, "zzz"), []);
  assert.equal(matchAssets(assets, "", 2).length, 2);
  assert.equal(assetSearchLabel(assets[0]), "AAPL");
  assert.equal(assetSearchLabel(assets[3]), "brk.b");
});

test("'/' focuses the search outside text fields; Ctrl/Cmd+K anywhere", () => {
  const key = (k: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean }> = {}) =>
    ({ key: k, metaKey: false, ctrlKey: false, altKey: false, ...mods });
  assert.equal(isSearchShortcut(key("/"), false), true);
  assert.equal(isSearchShortcut(key("/"), true), false);
  assert.equal(isSearchShortcut(key("k", { metaKey: true }), true), true);
  assert.equal(isSearchShortcut(key("K", { ctrlKey: true }), false), true);
  assert.equal(isSearchShortcut(key("k"), false), false);
  assert.equal(isSearchShortcut(key("k", { ctrlKey: true, altKey: true }), false), false);
});
