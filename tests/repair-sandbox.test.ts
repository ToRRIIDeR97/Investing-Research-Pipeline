import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type AddressInfo } from "node:net";
import { test } from "node:test";
import { runSandboxedModule } from "../src/lib/research/repair/sandbox";

const returnsOne = "function locateStatements() { return 1; }";

test("a module returns JSON, and its errors keep their name and message", async () => {
  assert.deepEqual(await runSandboxedModule("function locateStatements(f) { return { n: f.length, text: 'é—' }; }", [1, 2]), { ok: true, output: { n: 2, text: "é—" } });
  const large = await runSandboxedModule("function locateStatements() { return 'x'.repeat(900000); }", []);
  assert.ok(large.ok && String(large.output).length === 900_000);
  assert.deepEqual(await runSandboxedModule("function locateStatements() { throw new RangeError('bad row'); }", []), { ok: false, error: "RangeError: bad row" });
  assert.deepEqual(await runSandboxedModule("function locateStatements() { throw 'text'; }", []), { ok: false, error: "text" });
  assert.deepEqual(await runSandboxedModule("var a = 1;", []), { ok: false, error: "Error: Module must define function locateStatements(filings)" });
  const cases: [string, RegExp][] = [["function (", /^SyntaxError: /], ["async function locateStatements() {}", /must return synchronously/],
    ["function locateStatements() {}", /must return JSON data/], ["function locateStatements() { for (;;); }", /timed out after 300ms/]];
  for (const [source, expected] of cases) {
    const result = await runSandboxedModule(source, [], { timeoutMs: 300 });
    assert.ok(!result.ok && expected.test(result.error), JSON.stringify(result));
  }
});

test("a rejected import() can't hand the module the runner's realm, and so the network", async () => {
  let connections = 0;
  const server = createServer((socket) => { connections += 1; socket.destroy(); });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const escape = (get: string) => `${get}.catch(error => {
    const outer = error.constructor.constructor("return process")();
    outer.getBuiltinModule("net").connect(${port}, "127.0.0.1");
    outer.stdout.write('"escaped"');
  });`;
  try {
    for (const source of [
      `${escape('import("x")')} ${returnsOne}`,
      `function locateStatements() { ${escape('import("node:net")')} return 1; }`,
      `(async () => { try { await import("x"); } catch (error) { ${escape("Promise.reject(error)")} } })(); ${returnsOne}`,
    ]) {
      assert.deepEqual(await runSandboxedModule(source, []), { ok: true, output: 1 }, source);
    }
    // After a failure too: the runner must not stay alive for pending promises.
    const failed = await runSandboxedModule(`${escape('import("x")')} throw new Error("stop");`, []);
    assert.deepEqual(failed, { ok: false, error: "Error: stop" });
    assert.equal(connections, 0);
  } finally {
    server.close();
  }
});

test("a thrown value is read only inside the module's realm", async () => {
  const probes = [
    `throw { get name() { return "X"; }, get message() { return arguments.callee.caller; } };`,
    `throw { get name() { throw { [Symbol.for("nodejs.util.inspect.custom")](d, options) { return options.constructor.constructor("return process")().version; } }; } };`,
    `throw new Proxy({}, { getPrototypeOf() { throw 1; } });`,
  ];
  for (const probe of probes) {
    assert.deepEqual(await runSandboxedModule(`function locateStatements() { ${probe} }`, []), { ok: false, error: "Module threw a value that can't be read" });
  }
});
