// 素材文件夹落盘 store 专项测试（素材面收敛 2026-07-22 转正）。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configBackupPath } from "../configFileStore";
import {
  getAssetFolders,
  normalizeAssetFoldersState,
  saveAssetFolders,
  setAssetFoldersDirResolverForTests,
} from "./assetFolders";

const tempRoots: string[] = [];
let projectRoot = "";

beforeEach(() => {
  projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-assetfolders-"));
  tempRoots.push(projectRoot);
  setAssetFoldersDirResolverForTests((projectId) => (projectId === "proj-a" ? projectRoot : null));
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tempRoots.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("assetFolders · per-project .nomi/folders.json", () => {
  it("save → get 落盘往返；文件在 .nomi/folders.json", () => {
    const saved = saveAssetFolders({
      projectId: "proj-a",
      state: {
        version: 1,
        folders: [{ id: "f1", label: "主角参考", order: 0 }],
        assignments: { "nomi-local://asset/p/a.png": "f1" },
      },
    });
    expect(saved.ok).toBe(true);
    expect(fs.existsSync(path.join(projectRoot, ".nomi", "folders.json"))).toBe(true);
    const loaded = getAssetFolders({ projectId: "proj-a" });
    expect(loaded.ok).toBe(true);
    expect(loaded.state.folders).toEqual([{ id: "f1", label: "主角参考", order: 0 }]);
    expect(loaded.state.assignments["nomi-local://asset/p/a.png"]).toBe("f1");
  });

  it("项目定位不到 → ok:false（迁移器判无家可归）；未建过 → ok:true 空态", () => {
    expect(getAssetFolders({ projectId: "global" }).ok).toBe(false);
    const fresh = getAssetFolders({ projectId: "proj-a" });
    expect(fresh.ok).toBe(true);
    expect(fresh.state.folders).toEqual([]);
  });

  it("normalize 清洗：悬空归属（folderId 不存在）与空名文件夹被剔除，顺序按 order 排", () => {
    const state = normalizeAssetFoldersState({
      folders: [
        { id: "f2", label: "B夹", order: 5 },
        { id: "f1", label: "A夹", order: 1 },
        { id: "", label: "无id" },
        { id: "f3", label: "   " },
      ],
      assignments: { "url-a": "f1", "url-b": "ghost-folder", "": "f1" },
    });
    expect(state.folders.map((folder) => folder.id)).toEqual(["f1", "f2"]);
    expect(state.assignments).toEqual({ "url-a": "f1" });
  });

  it("损坏文件不当空、留住原件并拒绝后续保存覆盖，修复后恢复可写", () => {
    const file = path.join(projectRoot, ".nomi", "folders.json");
    const broken = '{"version":1,"folders":[{"id":"f1"';
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, broken, "utf8");

    const loaded = getAssetFolders({ projectId: "proj-a" });
    expect(loaded.ok).toBe(false);
    expect(loaded.error).toMatch(/corrupt/i);
    expect(loaded.reason).toBe("corrupt");
    expect(loaded.filePath).toBe(file);
    expect(fs.readFileSync(file, "utf8")).toBe(broken);

    const blocked = saveAssetFolders({
      projectId: "proj-a",
      state: { version: 1, folders: [{ id: "new", label: "新夹", order: 0 }], assignments: {} },
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toMatch(/CONFIG_UNREADABLE_READ_ONLY/);
    expect(fs.readFileSync(file, "utf8")).toBe(broken);

    // 外部修好文件后，读通自动销账，恢复正常读写。
    const repaired = { version: 1, folders: [{ id: "f1", label: "已恢复", order: 0 }], assignments: {} };
    fs.writeFileSync(file, JSON.stringify(repaired), "utf8");
    expect(getAssetFolders({ projectId: "proj-a" })).toEqual({ ok: true, state: repaired });
    expect(saveAssetFolders({
      projectId: "proj-a",
      state: { ...repaired, folders: [...repaired.folders, { id: "f2", label: "续加", order: 1 }] },
    }).ok).toBe(true);
  });

  it("未先读直接保存也不覆盖损坏的 folders.json", () => {
    const file = path.join(projectRoot, ".nomi", "folders.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "null", "utf8");

    const blocked = saveAssetFolders({
      projectId: "proj-a",
      state: { version: 1, folders: [{ id: "f1", label: "覆盖尝试", order: 0 }], assignments: {} },
    });
    expect(blocked.ok).toBe(false);
    expect(fs.readFileSync(file, "utf8")).toBe("null");
  });

  it("写盘走原子替换并留 .bak，写失败时旧分组逐字节完整且无残留临时文件", () => {
    const file = path.join(projectRoot, ".nomi", "folders.json");
    const first = { version: 1 as const, folders: [{ id: "f1", label: "第一版", order: 0 }], assignments: {} };
    const second = { version: 1 as const, folders: [{ id: "f1", label: "第二版", order: 0 }], assignments: {} };
    expect(saveAssetFolders({ projectId: "proj-a", state: first }).ok).toBe(true);
    expect(saveAssetFolders({ projectId: "proj-a", state: second }).ok).toBe(true);
    expect(JSON.parse(fs.readFileSync(configBackupPath(file), "utf8"))).toEqual(first);
    const snapshot = fs.readFileSync(file, "utf8");

    const enospc = Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
    vi.spyOn(fs, "renameSync").mockImplementationOnce(() => { throw enospc; });
    const failed = saveAssetFolders({
      projectId: "proj-a",
      state: { version: 1, folders: [{ id: "f3", label: "失败版", order: 0 }], assignments: {} },
    });
    expect(failed.ok).toBe(false);
    expect(failed.error).toContain("ENOSPC");
    expect(fs.readFileSync(file, "utf8")).toBe(snapshot);
    expect(fs.readdirSync(path.dirname(file)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });
});
