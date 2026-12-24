import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const symlinkSkip: false | string = (() => {
  const dir = mkdtempSync(join(tmpdir(), "symlink-probe-"));
  try {
    writeFileSync(join(dir, "target"), "");
    symlinkSync(join(dir, "target"), join(dir, "link"));
    return false;
  } catch {
    return "this machine can't create symlinks (on Windows, turn on Developer Mode)";
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
})();

export const posixShellSkip: false | string = process.platform === "win32" ? "needs a POSIX shell to stand in for python3" : false;
