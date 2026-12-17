import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "vitest";
import { resolveDevStoragePaths } from "./dev-storage.mjs";

describe("resolveDevStoragePaths", () => {
  it("keeps default dev settings and projects inside the worktree profile", () => {
    const repoRoot = path.resolve("/workspace/Nomi-feature");
    const result = resolveDevStoragePaths({ repoRoot, rendererPort: 5273, env: {} });

    assert.equal(result.userDataDir, path.join(repoRoot, ".tmp", "electron-user-data", "dev-5273"));
    assert.equal(result.projectsDir, path.join(result.userDataDir, "projects"));
    assert.notEqual(result.projectsDir, path.join(process.env.HOME || "", "Documents", "Nomi Projects"));
  });

  it("preserves explicit settings and project overrides", () => {
    const result = resolveDevStoragePaths({
      repoRoot: "/workspace/Nomi-feature",
      rendererPort: 5274,
      env: {
        NOMI_ELECTRON_USER_DATA_DIR: "/tmp/nomi-dev-settings",
        NOMI_PROJECTS_DIR: "/tmp/nomi-dev-projects",
      },
    });

    assert.deepEqual(result, {
      userDataDir: "/tmp/nomi-dev-settings",
      projectsDir: "/tmp/nomi-dev-projects",
      hostConfigRoot: "/tmp/nomi-dev-settings/host-config",
    });
  });

  it("places projects below a custom user-data directory when no project override is supplied", () => {
    const result = resolveDevStoragePaths({
      repoRoot: "/workspace/Nomi-feature",
      rendererPort: 5275,
      env: { NOMI_ELECTRON_USER_DATA_DIR: "/tmp/nomi-custom-profile" },
    });

    assert.equal(result.projectsDir, "/tmp/nomi-custom-profile/projects");
  });

  it("puts the host-config isolation root next to the dev profile so pnpm dev cannot touch real Cursor / Claude Desktop config", () => {
    const repoRoot = path.resolve("/workspace/Nomi-feature");
    const result = resolveDevStoragePaths({ repoRoot, rendererPort: 5273, env: {} });
    assert.equal(result.hostConfigRoot, path.join(result.userDataDir, "host-config"));
    assert.equal(resolveDevStoragePaths({ repoRoot, rendererPort: 5273, env: { NOMI_HOST_CONFIG_ROOT: "/tmp/own-root" } }).hostConfigRoot, "/tmp/own-root");
  });

  it("dev-electron hands the isolation root to the app env", async () => {
    const { readFileSync } = await import("node:fs");
    assert.match(readFileSync(new URL("./dev-electron.mjs", import.meta.url), "utf8"), /NOMI_HOST_CONFIG_ROOT: devStorage\.hostConfigRoot/);
  });
});
