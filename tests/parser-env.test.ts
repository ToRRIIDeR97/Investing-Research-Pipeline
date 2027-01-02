import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { layOutPdf } from "../src/lib/financials/kpi-pdf";
import { readPdf } from "../src/lib/fundamentals/readers/pdf";
import { invokeDoclingParser } from "../src/lib/ingestion/parser";
import { parserEnv } from "../src/lib/parser-env";

test("the environment of a parser keeps what it needs to run and drops credentials", () => {
  const kept = { PATH: "/bin", HOME: "/home/a", LC_ALL: "C", PYTHONPATH: "/p", HF_HOME: "/models", DOCLING_ARTIFACTS_PATH: "/d", HTTPS_PROXY: "http://p", VIRTUAL_ENV: "/v" };
  const dropped = { DATABASE_URL: "postgres://u:p@h/d", ANTHROPIC_API_KEY: "k", RESEARCH_OS_API_TOKEN: "t", PRAGMA_PROVIDER_1_API_KEY: "k",
    HF_TOKEN: "t", AWS_SECRET_ACCESS_KEY: "s", RESEARCH_MODEL_BASE_URL: "https://m" };
  assert.deepEqual(parserEnv({ ...kept, ...dropped }), kept);
});

test("the parsers of untrusted files are started without the app's credentials", { skip: process.platform === "win32" }, async () => {
  const folder = await mkdtemp(join(tmpdir(), "parser-env-test-")), seen = join(folder, "seen.txt");
  const saved = { PATH: process.env.PATH, ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY };
  try {
    await writeFile(join(folder, "python3"), `#!/bin/sh\n/usr/bin/env >> '${seen}'\necho '{"chunks":[],"tables":[],"metadata":{},"warnings":[],"error":"stub"}'\n`);
    await chmod(join(folder, "python3"), 0o755);
    process.env.PATH = `${folder}${delimiter}${saved.PATH}`;
    process.env.ANTHROPIC_API_KEY = "sk-planted";
    await readPdf(new Uint8Array([1]));
    await layOutPdf(new Uint8Array([1])).catch(() => undefined);
    await invokeDoclingParser(join(folder, "python3"));
    const env = await readFile(seen, "utf8");
    assert.equal(env.match(/^PATH=/gm)?.length, 3);
    assert.doesNotMatch(env, /sk-planted/);
  } finally {
    for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
    await rm(folder, { recursive: true, force: true });
  }
});
