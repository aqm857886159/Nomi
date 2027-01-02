// 下载/输出偏好持久化 —— 存 userData/download-prefs.json（非用户数据、丢了只是回退默认、无损）。
// 两件事同住这一份：① 记住上次「另存」到的目录（fb-20260724）；② 集中设置页「自动另存」的开关+目录
//（2026-08-01，生成完自动复制一份到用户目录）。所有写都走 writePrefs 做 merge——写一个字段绝不抹掉另一个。
import path from "node:path";
import { ensureDir, getSettingsRoot } from "../runtimePaths";
import { configReadFailure, quarantineUnreadableConfigFile, readConfigFile, writeConfigFileAtomic } from "../configFileStore";
import type { AutoSavePrefs } from "../shared/contracts/autoSave";

const PREFS_FILE = "download-prefs.json";

type DownloadPrefs = { lastDir?: string; autoSaveEnabled?: boolean; autoSaveDir?: string };

function prefsPath(): string {
  return path.join(getSettingsRoot(), PREFS_FILE);
}

// 首次使用才是默认关。文件被占用时无法知道开关位置，不把空值交给设置页或生成收尾。
function readPrefs(): DownloadPrefs | null {
  const file = prefsPath();
  const result = readConfigFile<DownloadPrefs>(file, (value) => !!value && typeof value === "object" && !Array.isArray(value));
  if (result.status === "ok") return result.value;
  if (result.status === "missing") return configReadFailure(file) ? null : {};
  quarantineUnreadableConfigFile(file); // 只给损坏的 JSON 留底，临时锁定的原件不动。
  return null;
}

function requirePrefs(): DownloadPrefs {
  const prefs = readPrefs();
  if (!prefs) throw new Error("download_prefs_unreadable");
  return prefs;
}

// 只记录本进程已提交的自动另存设置变动：
//   - autoSaveRevision：开关或目录任一变动就递增（用于判断存放目录是否已切换，切换后清老暂存并改存新目录）；
//   - autoSaveOffGeneration：每次关闭自动另存递增（关过一次的旧任务即使随后重开也不再写盘）。
let autoSaveRevision = 0;
let autoSaveOffGeneration = 0;
export function currentAutoSaveRevision(): number {
  return autoSaveRevision;
}
export function currentAutoSaveOffGeneration(): number {
  return autoSaveOffGeneration;
}

/** merge 写：同一份 JSON 同时存 lastDir 与自动另存字段，改一处绝不覆盖另一处。写不进就抛，由调用方决定要不要说。 */
function writePrefs(patch: DownloadPrefs): void {
  ensureDir(getSettingsRoot());
  const previous = requirePrefs();
  const next = { ...previous, ...patch };
  writeConfigFileAtomic(prefsPath(), next);
  if (next.autoSaveEnabled !== previous.autoSaveEnabled || next.autoSaveDir !== previous.autoSaveDir) {
    autoSaveRevision += 1;
  }
  if (patch.autoSaveEnabled === false) {
    autoSaveOffGeneration += 1;
  }
}

export function getLastDownloadDir(): string {
  const dir = readPrefs()?.lastDir;
  return typeof dir === "string" ? dir : "";
}

export function rememberDownloadDir(dir: string): void {
  const trimmed = String(dir || "").trim();
  if (!trimmed) return;
  try {
    writePrefs({ lastDir: trimmed });
  } catch {
    /* 没记住只是下次回退到系统下载夹，这次下载已经好了 */
  }
}

/** 自动另存偏好：默认关、目录空。enabled 严格布尔（缺省/脏值 → false，绝不误开自动写盘）。 */
export function getAutoSavePrefs(): AutoSavePrefs {
  const prefs = requirePrefs();
  return {
    enabled: prefs.autoSaveEnabled === true,
    dir: typeof prefs.autoSaveDir === "string" ? prefs.autoSaveDir : "",
  };
}

/** 这是用户亲手拨的开关：写不进就抛，设置页要如实说「没改成」。 */
export function setAutoSavePrefs(next: AutoSavePrefs): AutoSavePrefs {
  const enabled = Boolean(next.enabled);
  const dir = String(next.dir || "").trim();
  writePrefs({ autoSaveEnabled: enabled, autoSaveDir: dir });
  return { enabled, dir };
}

/**
 * 选另存对话框 defaultPath 的目录：上次用过且**仍存在**的目录优先，否则系统下载夹。
 * 纯函数（目录存在性由调用方注入），单测钉死「上次目录没了不会把用户带进死路径」。
 */
export function pickDownloadDir(lastDir: string, downloadsDir: string, dirExists: (dir: string) => boolean): string {
  const candidate = String(lastDir || "").trim();
  return candidate && dirExists(candidate) ? candidate : downloadsDir;
}
