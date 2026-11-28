import assert from "node:assert/strict";
import test from "node:test";
import { ApiError, handleApiError, readJson } from "../src/lib/api/errors";

// postgres.js raises errors shaped like this for `WHERE id = 'abc'` on a uuid column.
const invalidUuid = () => Object.assign(new Error('invalid input syntax for type uuid: "abc"'), { code: "22P02", severity: "ERROR" });

test("a malformed id from Postgres is a 400, bare or wrapped by drizzle, not a 500", async () => {
  const bare = handleApiError(invalidUuid());
  assert.equal(bare.status, 400);
  assert.deepEqual(await bare.json(), { error: "Invalid identifier", code: "INVALID_ID" });
  const wrapped = handleApiError(Object.assign(new Error("Failed query: select ..."), { cause: invalidUuid() }));
  assert.equal(wrapped.status, 400);
});

test("other errors keep their status: ApiError as given, anything else 500 without details", async () => {
  assert.equal(handleApiError(new ApiError("Not found", 404, "NOT_FOUND")).status, 404);
  // The same code without Postgres's severity field is not a database error.
  const other = handleApiError(Object.assign(new Error("boom"), { code: "22P02" }));
  assert.equal(other.status, 500);
  assert.deepEqual(await other.json(), { error: "Internal server error" });
});

test("a request body that isn't JSON is a 400 INVALID_JSON, not a 500", async () => {
  const bad = new Request("http://localhost/api/assets", { method: "POST", body: "{not json" });
  const error = await readJson(bad).then(() => null, (caught) => caught);
  assert.ok(error instanceof ApiError);
  const response = handleApiError(error);
  assert.equal(response.status, 400);
  assert.equal((await response.json()).code, "INVALID_JSON");
  assert.deepEqual(await readJson(new Request("http://localhost/x", { method: "POST", body: '{"a":1}' })), { a: 1 });
});
