import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { probeCodexLoginStatus as legacyProbe, queryCodexImageOperation, startCodexImageOperation } from "./codexCli";
import { probeCodexLoginStatus } from "./codexCliProbe";

const windows = process.platform === "win32";
let root: string;

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "nomi codex status "));
  for (const key of ["HOME", "USERPROFILE", "CODEX_HOME", "APPDATA", "LOCALAPPDATA", "NOMI_USER_DATA_DIR"]) {
    vi.stubEnv(key, root);
  }
  vi.stubEnv("CODEX_BIN", "");
  vi.stubEnv("PATH", root);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { force: true, recursive: true });
});

function fakeCodex(directory: string, lines: readonly string[], exitCode: number, options?: { generate?: boolean; hang?: boolean }): string {
  mkdirSync(directory, { recursive: true });
  const bin = path.join(directory, windows ? "codex.cmd" : "codex");
  const script = windows ? [
    "@echo off",
    'if "%~1 %~2 %~3"=="login status " goto status',
    ...(options?.generate ? ['echo fixture dispatch>"%CODEX_HOME%\\fixture-dispatch.txt"'] : []),
    "exit /b 99",
    ":status",
    ...lines.map((line) => `>&2 echo ${line}`),
    ...(options?.hang ? [":wait", "goto wait"] : []),
    `exit /b ${exitCode}`,
  ] : [
    "#!/bin/sh",
    'if [ "$#" != 2 ] || [ "$1" != login ] || [ "$2" != status ]; then',
    ...(options?.generate ? ['echo fixture dispatch > "$CODEX_HOME/fixture-dispatch.txt"'] : []),
    "exit 99",
    "fi",
    ...lines.map((line) => `printf '%s\\n' '${line}' >&2`),
    ...(options?.hang ? ["exec /bin/sleep 30"] : []),
    `exit ${exitCode}`,
  ];
  writeFileSync(bin, script.join(windows ? "\r\n" : "\n") + "\n", { mode: 0o755 });
  return bin;
}

describe("Codex login status", () => {
  it("keeps the old probe export backed by the read-only module", () => {
    expect(legacyProbe).toBe(probeCodexLoginStatus);
  });
  it.each([
    { lines: ["Logged in using ChatGPT"], exitCode: 0, status: "chatgpt" },
    { lines: ["Not logged in"], exitCode: 1, status: "not-logged-in" },
    { lines: ["API key configured - fixture-***12345", "Authentication is checked when you send a request."], exitCode: 0, status: "api-key-only" },
    { lines: ["Logged in using an API key - ***"], exitCode: 0, status: "api-key-only" },
    { lines: ["Logged in using workload identity", "Account email: fixture@example.invalid"], exitCode: 0, status: "other-login" },
    { lines: ["Not logged in"], exitCode: 0, status: "unknown" },
    { lines: ["Logged in using ChatGPT"], exitCode: 1, status: "unknown" },
    { lines: ["Logged in using ChatGPT", "Not logged in"], exitCode: 0, status: "unknown" },
    { lines: ["error: unrecognized subcommand status"], exitCode: 2, status: "unknown" },
  ])("returns only $status for exit $exitCode and $lines", async ({ lines, exitCode, status }) => {
    vi.stubEnv("CODEX_BIN", fakeCodex(path.join(root, "configured"), lines, exitCode));
    await expect(probeCodexLoginStatus()).resolves.toEqual({ status });
  });

  it("prefers the configured executable over another Codex on PATH", async () => {
    fakeCodex(root, ["Logged in using ChatGPT"], 0);
    vi.stubEnv("CODEX_BIN", fakeCodex(path.join(root, "configured"), ["Not logged in"], 1, { generate: true }));
    await expect(probeCodexLoginStatus()).resolves.toEqual({ status: "not-logged-in" });

    const writeAsset = vi.fn();
    const { response } = await startCodexImageOperation({ projectId: "fixture", prompt: "fixture", writeAsset });
    await expect.poll(async () => (await queryCodexImageOperation({
      projectId: "fixture", taskId: response.submit_id, writeAsset,
    })).response.gen_status).toBe("fail");
    expect(existsSync(path.join(root, "fixture-dispatch.txt"))).toBe(true);
    expect(writeAsset).not.toHaveBeenCalled();
  });

  it.runIf(windows)("resolves a Codex on PATH and distinguishes an isolated missing executable", async () => {
    await expect(probeCodexLoginStatus()).resolves.toEqual({ status: "not-installed" });
    fakeCodex(root, ["Logged in using ChatGPT"], 0);
    await expect(probeCodexLoginStatus()).resolves.toEqual({ status: "chatgpt" });
  });

  it.runIf(windows)("does not run a Windows app execution alias or a variable-expanding shim path", async () => {
    for (const directory of [path.join(root, "Microsoft", "WindowsApps"), path.join(root, "%USERNAME%")]) {
      vi.stubEnv("CODEX_BIN", fakeCodex(directory, ["Logged in using ChatGPT"], 0));
      await expect(probeCodexLoginStatus()).resolves.toEqual({ status: "unknown" });
    }
  });

  it("times out even if the CLI emitted a recognized line", async () => {
    vi.stubEnv("CODEX_BIN", fakeCodex(root, ["Logged in using ChatGPT"], 0, { hang: true }));
    await expect(probeCodexLoginStatus()).resolves.toEqual({ status: "timeout" });
  });

  it("treats output beyond the process cap as unknown", async () => {
    const lines = ["Logged in using ChatGPT", ...Array.from({ length: 100 }, () => "x".repeat(100))];
    vi.stubEnv("CODEX_BIN", fakeCodex(root, lines, 0));
    await expect(probeCodexLoginStatus()).resolves.toEqual({ status: "unknown" });
  });
});
