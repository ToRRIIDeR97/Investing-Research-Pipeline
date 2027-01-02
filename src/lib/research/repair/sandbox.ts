import { spawn } from "node:child_process";

export type SandboxResult = { ok: true; output: unknown } | { ok: false; error: string };

// The module's promises must never run: a rejected import() carries an error of the runner's own realm, whose constructor
// leads to `process` and the network. So the runner writes the result and exits in the same tick, before any microtask,
// reads a thrown value only inside the module's realm, and refuses string code generation in its own realm too.
const RUNNER = `
"use strict";
const vm = require("node:vm");
const fs = require("node:fs");
const finish = (fd, text, code) => {
  const bytes = Buffer.from(text);
  for (let at = 0; at < bytes.length;) {
    try { at += fs.writeSync(fd, bytes, at); }
    catch (error) { if (error.code !== "EAGAIN") break; }
  }
  process.exit(code);
};
const chunks = [];
process.stdin.on("data", chunk => { chunks.push(chunk); });
process.stdin.on("end", () => {
  let describe;
  try {
    const { source, input, timeoutMs } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const context = vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } });
    describe = vm.runInContext('error => "" + (error && error.name ? error.name + ": " + error.message : error)', context);
    context.__input = JSON.stringify(input);
    vm.runInContext(source, context, { timeout: timeoutMs, filename: "repair-module.js" });
    const output = vm.runInContext(
      'if (typeof locateStatements !== "function") throw new Error("Module must define function locateStatements(filings)");' +
      'const __result = locateStatements(JSON.parse(__input));' +
      'if (__result && typeof __result.then === "function") throw new Error("locateStatements must return synchronously");' +
      'JSON.stringify(__result)', context, { timeout: timeoutMs });
    if (typeof output !== "string") throw new Error("locateStatements must return JSON data");
    finish(1, output, 0);
  } catch (error) {
    let text;
    try { text = error instanceof Error ? error.name + ": " + error.message : describe(error); } catch {}
    finish(2, typeof text === "string" ? text : "Module threw a value that can't be read", 3);
  }
});`;

export function runSandboxedModule(source: string, input: unknown,
  options: { timeoutMs?: number; maxOutputBytes?: number; maxMemoryMb?: number } = {}): Promise<SandboxResult> {
  const timeoutMs = options.timeoutMs ?? 5000;
  const maxOutputBytes = options.maxOutputBytes ?? 1024 * 1024;
  return new Promise(resolve => {
    const child = spawn(process.execPath, ["--permission", "--disallow-code-generation-from-strings", `--max-old-space-size=${options.maxMemoryMb ?? 96}`, "-e", RUNNER],
      { env: {} as NodeJS.ProcessEnv, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let stdout = "", stderr = "", settled = false;
    const finish = (result: SandboxResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (child.exitCode === null) child.kill("SIGKILL");
      resolve(result);
    };
    const timer = setTimeout(() => finish({ ok: false, error: `Module timed out after ${timeoutMs} ms` }), timeoutMs + 2000);
    child.stdout.setEncoding("utf8").on("data", chunk => {
      stdout += chunk;
      if (Buffer.byteLength(stdout) > maxOutputBytes) finish({ ok: false, error: `Module output exceeds ${maxOutputBytes} bytes` });
    });
    child.stderr.setEncoding("utf8").on("data", chunk => { if (stderr.length < 4000) stderr += chunk; });
    child.on("error", error => finish({ ok: false, error: `Sandbox failed to start: ${error.message}` }));
    child.on("close", code => {
      if (code !== 0) return finish({ ok: false, error: (stderr.trim() || `Module process exited with code ${code}`).slice(0, 1000) });
      try { finish({ ok: true, output: JSON.parse(stdout) }); }
      catch { finish({ ok: false, error: "Module output is not valid JSON" }); }
    });
    child.stdin.on("error", () => { /* the child may exit before reading all input */ });
    child.stdin.end(JSON.stringify({ source, input, timeoutMs }));
  });
}
