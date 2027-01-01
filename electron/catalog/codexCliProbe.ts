// Codex discovery and login checks are usable by the catalog without loading image execution.
import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, readdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

type CodexSpawnInvocation = { command: string; args: string[] };

export type CodexLoginStatus = {
  status: "chatgpt" | "not-installed" | "not-logged-in" | "api-key-only" | "other-login" | "unknown" | "timeout";
};

const CODEX_STATUS_TIMEOUT_MS = 3_000;
const CODEX_STATUS_MAX_OUTPUT_BYTES = 8_192;

export function codexNvmVersionsDir(home: string): string {
  return path.join(home, ".nvm", "versions", "node");
}

async function readNvmVersions(home: string): Promise<string[]> {
  try {
    const entries = await readdir(codexNvmVersionsDir(home), { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    return [];
  }
}

/** nvm 各 node 版本的 bin 目录（新版本在前）。 */
function nvmBinDirs(home: string, versions: readonly string[]): string[] {
  const parse = (version: string) => version.replace(/^v/, "").split(".").map((n) => Number(n) || 0);
  return [...versions].sort((a, b) => {
    const [a0, a1, a2] = parse(a);
    const [b0, b1, b2] = parse(b);
    return b0 - a0 || b1 - a1 || b2 - a2;
  }).map((version) => path.join(codexNvmVersionsDir(home), version, "bin"));
}

/** codex 全局安装的常见落点（npm -g → /usr/local/bin、/opt/homebrew/bin、nvm；pnpm/bun/volta 各有家目录）。 */
function codexInstallDirs(platform: NodeJS.Platform, home: string, nvmVersions: readonly string[]): string[] {
  if (platform === "win32") return [];
  return [
    path.join(home, ".local", "bin"),
    "/usr/local/bin",
    "/opt/homebrew/bin",
    path.join(home, "bin"),
    path.join(home, ".bun", "bin"),
    path.join(home, ".volta", "bin"),
    platform === "darwin" ? path.join(home, "Library", "pnpm") : path.join(home, ".local", "share", "pnpm"),
    ...nvmBinDirs(home, nvmVersions),
  ];
}

/** Finder 启动的 GUI 不继承完整 PATH，先找已知安装位再查 PATH。 */
export function candidateCodexBins(platform: NodeJS.Platform, home: string, nvmVersions: readonly string[]): string[] {
  if (platform === "win32") {
    return [
      process.env.CODEX_BIN || "",
      path.join(home, "AppData", "Local", "Microsoft", "WindowsApps", "codex.exe"),
      "codex.cmd",
      "codex.exe",
      "codex",
    ].filter(Boolean);
  }
  return [...codexInstallDirs(platform, home, nvmVersions).map((dir) => path.join(dir, "codex")), "codex"];
}

async function isCodexExecutable(candidate: string): Promise<boolean> {
  if (!path.isAbsolute(candidate)) return false;
  try {
    if (!(await stat(candidate)).isFile()) return false;
    if (process.platform !== "win32") await access(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function firstExecutable(candidates: readonly string[]): Promise<string | undefined> {
  for (const candidate of candidates) {
    if (await isCodexExecutable(candidate)) return candidate;
  }
}

/** Login status and image execution must select the same concrete CLI. */
export async function resolveCodexBin(): Promise<string | undefined> {
  const override = (process.env.CODEX_BIN || "").trim();
  if (await isCodexExecutable(override)) return override;
  const platform = process.platform;
  const home = os.homedir();
  const candidates = candidateCodexBins(platform, home, platform === "win32" ? [] : await readNvmVersions(home));
  const known = await firstExecutable(candidates);
  if (known) return known;
  const dirs = (process.env.PATH || "").split(path.delimiter).filter((dir) => path.isAbsolute(dir));
  const names = candidates.filter((entry) => /^codex(?:\.cmd|\.exe)?$/i.test(entry));
  return firstExecutable(names.flatMap((name) => dirs.map((dir) => path.join(dir, name))));
}

/** Merge the known installation directories into the CLI environment. */
export function buildCodexSpawnEnv(base: NodeJS.ProcessEnv, platform: NodeJS.Platform, home: string, nvmVersions: readonly string[]): NodeJS.ProcessEnv {
  const mergedPath = [...codexInstallDirs(platform, home, nvmVersions), base.PATH || ""].filter(Boolean).join(path.delimiter);
  return { ...base, PATH: mergedPath };
}

export async function resolveCodexSpawnEnv(): Promise<NodeJS.ProcessEnv> {
  const platform = process.platform;
  const home = os.homedir();
  const versions = platform === "win32" ? [] : await readNvmVersions(home);
  return buildCodexSpawnEnv(process.env, platform, home, versions);
}

function quoteWindowsCmdArg(arg: string): string {
  if (!arg) return "\"\"";
  return `"${arg.replace(/"/g, "\\\"")}"`;
}

function needsCmdWrapper(bin: string, platform = process.platform): boolean {
  return platform === "win32" && /\.(?:cmd|bat)$/i.test(bin);
}

export function buildCodexSpawnInvocation(bin: string, args: string[], platform = process.platform): CodexSpawnInvocation {
  if (!needsCmdWrapper(bin, platform)) return { command: bin, args };
  const commandLine = [quoteWindowsCmdArg(bin), ...args.map(quoteWindowsCmdArg)].join(" ");
  return {
    command: "cmd.exe",
    args: ["/d", "/s", "/c", `"${commandLine}"`],
  };
}

export function prepareCodexSpawn(bin: string, args: string[]): (CodexSpawnInvocation & { windowsVerbatimArguments: boolean }) | undefined {
  const invocation = buildCodexSpawnInvocation(bin, args);
  const wrapped = needsCmdWrapper(bin);
  if (!wrapped) return { ...invocation, windowsVerbatimArguments: false };
  // cmd.exe can expand variables even inside quotes. Resolve the shell outside PATH and cwd.
  const systemRoot = process.env.SystemRoot || "";
  if (/[%!"\r\n]/.test(bin) || !path.isAbsolute(systemRoot)) return;
  return { ...invocation, command: path.join(systemRoot, "System32", invocation.command), windowsVerbatimArguments: true };
}

function parseCodexLoginStatus(code: number, stdout: string, stderr: string): CodexLoginStatus {
  // CLI reference documents the exit status. The marker strings are from upstream cli/src/login.rs.
  const lines = [stdout.trim(), stderr.trim()].filter(Boolean).join("\n").split(/\r?\n/);
  const [marker, notice] = lines;
  if (code === 1 && lines.length === 1 && marker === "Not logged in") return { status: "not-logged-in" };
  if (code !== 0) return { status: "unknown" };
  if (lines.length === 1 && marker === "Logged in using ChatGPT") return { status: "chatgpt" };
  if (/^(?:Logged in using an API key|API key configured) - \S+$/.test(marker)
    && (lines.length === 1 || (lines.length === 2 && notice === "Authentication is checked when you send a request."))) {
    return { status: "api-key-only" };
  }
  if (marker === "Logged in using workload identity" || (lines.length === 1
    && /^Logged in using (?:access token|personal access token|Amazon Bedrock API key|Amazon Bedrock AWS access keys)$/.test(marker))) {
    return { status: "other-login" };
  }
  return { status: "unknown" };
}

/** Read-only auth mode. The bounded CLI output stays inside this call. */
export async function probeCodexLoginStatus(): Promise<CodexLoginStatus> {
  const bin = await resolveCodexBin();
  if (!bin) return { status: "not-installed" };
  // Windows app aliases can activate the Store instead of running the installed CLI.
  if (process.platform === "win32" && /[\\/]Microsoft[\\/]WindowsApps(?:[\\/]|$)/i.test(bin)) return { status: "unknown" };
  const invocation = prepareCodexSpawn(bin, ["login", "status"]);
  if (!invocation) return { status: "unknown" };
  try {
    const env = await resolveCodexSpawnEnv();
    return await new Promise<CodexLoginStatus>((resolve) => {
      const child = execFile(invocation.command, invocation.args, {
        cwd: os.tmpdir(), env, shell: false, windowsHide: true,
        windowsVerbatimArguments: invocation.windowsVerbatimArguments, timeout: CODEX_STATUS_TIMEOUT_MS,
        maxBuffer: CODEX_STATUS_MAX_OUTPUT_BYTES, killSignal: "SIGKILL",
      }, (error, stdout, stderr) => {
        if (!error) resolve(parseCodexLoginStatus(0, stdout, stderr));
        else if (typeof error.code === "number") resolve(parseCodexLoginStatus(error.code, stdout, stderr));
        else if (error.code === "ENOENT") {
          void stat(bin).then(() => resolve({ status: "unknown" }), () => resolve({ status: "not-installed" }));
        } else if (error.killed && error.signal === "SIGKILL" && !error.code) resolve({ status: "timeout" });
        else resolve({ status: "unknown" });
      });
      child.stdin?.on("error", () => { /* The process callback reports the exit status. */ });
      child.stdin?.end();
    });
  } catch {
    return { status: "unknown" };
  }
}
