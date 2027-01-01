import { execFile } from "node:child_process";
import { accessSync, constants, existsSync, realpathSync } from "node:fs";
import { delimiter, isAbsolute, join, relative } from "node:path";
import { promisify } from "node:util";

export interface SandboxPolicy {
  writeDir: string;
  hiddenDirs: string[];
  readDirs: string[];
}

export interface SandboxOptions {
  platform?: NodeJS.Platform;
  env?: Record<string, string | undefined>;
  which?: (name: string) => string | null;
}

export const SANDBOX_OPT_OUT = "BACKTEST_SANDBOX";

function real(path: string) {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function inside(directory: string, path: string) {
  const rel = relative(directory, path);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function whichOnPath(name: string, env: Record<string, string | undefined> = process.env) {
  if (isAbsolute(name)) {
    try { accessSync(name, constants.X_OK); return name; } catch { return null; }
  }
  for (const dir of (env.PATH || "").split(delimiter).filter(Boolean)) {
    try { accessSync(join(dir, name), constants.X_OK); return join(dir, name); } catch { /* next */ }
  }
  return null;
}

const sbString = (path: string) => JSON.stringify(real(path));

const MAC_TEMP_ROOTS = ["/private/tmp", "/private/var/tmp", "/private/var/folders"];

export function macProfile(policy: SandboxPolicy) {
  const hidden = [...policy.hiddenDirs, ...MAC_TEMP_ROOTS];
  return [
    "(version 1)",
    "(allow default)",
    "(deny network*)",
    "(deny process-fork)",
    "(deny mach-lookup)",
    "(deny appleevent-send)",
    "(deny system-socket)",
    "(deny file-write*)",
    `(allow file-write* (subpath ${sbString(policy.writeDir)}) (literal "/dev/null"))`,
    `(deny file-read* ${hidden.map((dir) => `(subpath ${sbString(dir)})`).join(" ")})`,
    `(allow file-read* ${[policy.writeDir, ...policy.readDirs].map((dir) => `(subpath ${sbString(dir)})`).join(" ")})`,
  ].join("\n");
}

// A network namespace doesn't cover Unix sockets reached by path, and a read-only mount still lets them be connected to.
// /run holds Docker's, the user session bus's and PostgreSQL's, each a way out of the sandbox. NixOS keeps programs there.
const LINUX_RUN = ["--tmpfs", "/run", "--ro-bind-try", "/run/current-system", "/run/current-system"];

export function bwrapArgs(policy: SandboxPolicy) {
  return [
    "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp", "--tmpfs", "/var/tmp", ...LINUX_RUN,
    ...policy.hiddenDirs.flatMap((dir) => ["--tmpfs", real(dir)]),
    ...policy.readDirs.flatMap((dir) => ["--ro-bind-try", real(dir), real(dir)]),
    "--bind", real(policy.writeDir), real(policy.writeDir),
    "--unshare-all", "--die-with-parent", "--new-session", "--",
  ];
}

export function sandboxedCommand(command: string, args: string[], policy: SandboxPolicy, options: SandboxOptions = {}) {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const which = options.which ?? ((name: string) => whichOnPath(name, env));
  if (env[SANDBOX_OPT_OUT] === "off") return { file: command, args, sandbox: "none" as const };

  if (platform === "darwin") {
    const sandboxExec = which("/usr/bin/sandbox-exec");
    if (sandboxExec) return { file: sandboxExec, args: ["-p", macProfile(policy), command, ...args], sandbox: "sandbox-exec" as const };
  } else if (platform === "linux") {
    const bwrap = which("bwrap");
    if (bwrap) return { file: bwrap, args: [...bwrapArgs(policy), command, ...args], sandbox: "bwrap" as const };
  }
  throw new Error(`No OS sandbox for model-written backtest code on ${platform} (needs sandbox-exec on macOS or bwrap on Linux). ` +
    `Set ${SANDBOX_OPT_OUT}=off to run it unsandboxed.`);
}

const execFileAsync = promisify(execFile);
let runtime: Promise<{ executable: string; readPaths: string[] }> | null = null;

export function pythonRuntime(python: string, env: NodeJS.ProcessEnv) {
  runtime ??= execFileAsync(python, ["-c",
    "import json, site, sys; print(json.dumps([sys.executable] + sys.path + [sys.prefix, sys.base_prefix, site.getusersitepackages()]))"], { env })
    .then(({ stdout }) => {
      const [executable, ...paths] = JSON.parse(stdout) as string[];
      return { executable: executable || python, readPaths: [...new Set(paths.filter((path) => path && isAbsolute(path)).map(real))] };
    })
    .catch((error) => { runtime = null; throw error; });
  return runtime;
}

export function readDirsWithin(hiddenDirs: string[], paths: string[], exists: (path: string) => boolean = existsSync) {
  const hidden = hiddenDirs.map(real);
  return [...new Set(paths.filter(exists).map(real))].filter((path) => hidden.some((dir) => inside(dir, path)));
}
