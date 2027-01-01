import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { hasWorkspaceManifest } from "./workspaceManifest";
import type { WorkspaceRelocation } from "./workspaceSyncBaseline";
import { findAppOwnedLocation, isPathInside } from "./workspaceLocationPolicy";
import { shell, type MessageBoxOptions, type SaveDialogOptions } from "electron";
import type { DesktopTranslationKey } from "../desktopStrings";
import type { RecoveryInspection, RecoveryItem, RegistrationInspection, RegistrationRefusal } from "./workspaceRegistryRecovery";
import { projectLocationRejectedError } from "../shared/contracts/projectLocation";
import { desktopT } from "../i18n";
import { getSettingsRoot } from "../settings/settingsRoot";
import { listRegisteredWorkspaceRoots } from "./workspaceRegistry";
import { adoptConfirmedFolder, inspectProjectsSyncBatch } from "./workspaceSyncIpc";
import { canvasReadSurfaceRuntime } from "../capabilityCore/canvasReadSurfaceRuntime";

export type WorkspaceFolderSelection =
  | { canceled: true }
  | { canceled: false; rootPath: string }
  | { canceled: false; rejected: true; rootPath: string; reason: string };

// 外部文件夹信任边界（P1 安全根因 / 守纪律「信任边界缺失要补 denylist」）：
// 「打开文件夹」会往选中目录写 .nomi/assets/exports 并永久注册到库里。若用户误选
// 主目录本身或系统关键目录（照片/音乐/桌面/文档/下载/影片库、文件系统根、/System
// /Applications /Library 等），会污染这些目录且无法干净撤销。这里给一个从 os.homedir()
// + 平台系统根派生（不钉死绝对路径）的 denylist：命中直接拒绝并返回可读原因。
type SafetyOptions = {
  homedir?: string;
  platform?: NodeJS.Platform;
  readdir?: (dir: string) => string[];
};

export type WorkspaceFolderSafety =
  | { ok: true; isEmpty: boolean }
  | { ok: false; reason: string };

// home 下「不可作为工作区」的子目录名（系统/同步库，写入会污染用户资料）。
const PROTECTED_HOME_SUBDIRS = new Set([
  "Pictures",
  "Music",
  "Movies",
  "Videos",
  "Desktop",
  "Documents",
  "Downloads",
  "Library",
  "Applications",
  "Public",
  "Movies and TV",
]);

// 与平台无关的系统根（POSIX）。Windows 上多以盘符根/`C:\\Windows` 等表达，统一用
// 「等于文件系统根」+ 关键前缀判定，避免钉死特定卷标。
function systemRootPrefixes(platform: NodeJS.Platform): string[] {
  if (platform === "darwin") {
    // 故意不含 /var、/private、/tmp、/Volumes：/var/folders 与 /tmp 是用户临时目录、
    // /Volumes/<外置盘> 是放项目的合法位置。只拦真正 OS 拥有、写入即污染系统的根。
    return ["/System", "/Library", "/Applications", "/usr", "/bin", "/sbin", "/cores"];
  }
  if (platform === "win32") {
    return ["C:\\Windows", "C:\\Program Files", "C:\\Program Files (x86)"];
  }
  // Linux：同理不拦 /tmp、/var、/mnt、/media（用户可写/挂载点）。
  return ["/usr", "/bin", "/sbin", "/lib", "/boot", "/proc", "/sys", "/dev"];
}

function matchesRawSystemPath(rawPath: string, platform: NodeJS.Platform): boolean {
  const raw = String(rawPath || "").trim();
  if (!raw) return false;
  if (raw === "/" || raw === "\\") return true;
  if (/^[a-zA-Z]:[\\/]*$/.test(raw)) return true;

  if (platform === "win32") {
    const normalized = raw.replace(/\//g, "\\").toLowerCase();
    return systemRootPrefixes(platform).some((prefix) => {
      const candidate = prefix.toLowerCase();
      return normalized === candidate || normalized.startsWith(`${candidate}\\`);
    });
  }

  const normalized = raw.replace(/\\/g, "/");
  return systemRootPrefixes(platform).some((prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`));
}

function isProtectedSystemPath(rawPath: string, resolved: string, homedir: string, platform: NodeJS.Platform): boolean {
  if (matchesRawSystemPath(rawPath, platform)) return true;
  const root = path.parse(resolved).root;
  // 文件系统根本身。
  if (resolved === root || resolved === path.parse(root).root) return true;
  // home 根本身。
  if (resolved === path.resolve(homedir)) return true;
  // home 下的系统/同步库子目录（精确到第一层：~/Pictures 等）。
  const homeRel = path.relative(path.resolve(homedir), resolved);
  if (homeRel && !homeRel.startsWith("..") && !path.isAbsolute(homeRel)) {
    const firstSegment = homeRel.split(path.sep)[0];
    if (firstSegment && PROTECTED_HOME_SUBDIRS.has(firstSegment) && homeRel.split(path.sep).length === 1) {
      return true;
    }
  }
  // 平台系统根（前缀匹配，含目录本身与其内部）。
  for (const prefix of systemRootPrefixes(platform)) {
    if (resolved === prefix || resolved.startsWith(`${prefix}${path.sep}`)) return true;
  }
  return false;
}

/**
 * 评估某路径能否安全地作为 Nomi 工作区。
 * - 在 Nomi 自己的目录里（安装目录 / 应用数据 / 系统临时目录，判定见 workspaceLocationPolicy）→ `{ ok: false, reason }`，
 *   reason 是 ProjectLocationRejectedError[类别] 那句（渲染层按类别说清为什么，选择时和打开时都判）。
 * - 命中危险目录 denylist → `{ ok: false, reason }`（可读中文原因）。
 * - 安全 → `{ ok: true, isEmpty }`：isEmpty=false 表示目录已有非 Nomi 内容，IPC/UI 层据此
 *   要求用户二次确认（避免在塞满文件的目录里悄悄初始化工作区）。已是 Nomi 工作区
 *   （含 .nomi/project.json）的目录视为 isEmpty=true（可直接打开，无需确认）。
 */
export function assessWorkspaceFolderSafety(rootPath: string, options: SafetyOptions = {}): WorkspaceFolderSafety {
  const rawRootPath = String(rootPath || "").trim();
  if (!rawRootPath) {
    return { ok: false, reason: desktopT("workspace.invalidFolder") };
  }
  const homedir = path.resolve(options.homedir ?? os.homedir());
  const platform = options.platform ?? process.platform;
  const resolved = path.resolve(rawRootPath);

  const appOwned = findAppOwnedLocation(resolved);
  if (appOwned) return { ok: false, reason: projectLocationRejectedError(appOwned.kind, resolved).message };

  if (isProtectedSystemPath(rawRootPath, resolved, homedir, platform)) {
    return {
      ok: false,
      reason: desktopT("workspace.protectedFolder", { path: resolved }),
    };
  }

  // 已是 Nomi 工作区 → 直接可打开，不算「非空需确认」。
  if (hasWorkspaceManifest(resolved)) {
    return { ok: true, isEmpty: true };
  }

  const readdir = options.readdir ?? ((dir: string) => fs.readdirSync(dir));
  let entries: string[];
  try {
    entries = readdir(resolved);
  } catch {
    // 读不到（尚不存在/将由 createDirectory 新建）→ 视为空目录，可安全初始化。
    return { ok: true, isEmpty: true };
  }
  // 忽略隐藏的系统噪声文件（.DS_Store 等），它们不构成「用户内容」。
  const meaningful = entries.filter((name) => name !== ".DS_Store" && name !== "Thumbs.db");
  return { ok: true, isEmpty: meaningful.length === 0 };
}

type WorkspaceFolderDialogProperty = "openDirectory" | "createDirectory";

export type WorkspaceFolderDialog = {
  showOpenDialog: (options: { properties: WorkspaceFolderDialogProperty[]; title?: string; buttonLabel?: string }) => Promise<{
    canceled: boolean;
    filePaths: string[];
  }>;
};

type WorkspaceProjectCreator = (record: unknown) => unknown;

export type WorkspaceOpenFolderPayload = {
  rootPath: string;
  initialize?: boolean;
  name?: string;
};

export type WorkspaceOpenFolderDeps = {
  createProject: WorkspaceProjectCreator;
  registration?: RegistrationChoice;
  allowInitialization?: () => void;
  selectedRootPaths?: ReadonlySet<string>;
  // 第二参 isEmpty=false 表示目标目录已有非 Nomi 内容，UI 应让用户二次确认再初始化。
  confirmInitialize?: (rootPath: string, info: { isEmpty: boolean }) => Promise<boolean> | boolean;
  homedir?: string;
};

export async function selectWorkspaceFolder(
  dialog: WorkspaceFolderDialog,
  options: { homedir?: string; existingOnly?: boolean } = {},
): Promise<WorkspaceFolderSelection> {
  const result = await dialog.showOpenDialog({
    title: desktopT("workspace.selectTitle"),
    buttonLabel: options.existingOnly ? recoveryText("choose") : desktopT("workspace.openButton"),
    properties: options.existingOnly ? ["openDirectory"] : ["openDirectory", "createDirectory"],
  });
  if (result.canceled || !result.filePaths[0]) {
    return { canceled: true };
  }
  const rootPath = path.resolve(result.filePaths[0]);
  // 选中即校验：命中危险目录直接回 rejected + 原因，让上层弹错而不是默默往里写。
  const safety = assessWorkspaceFolderSafety(rootPath, { homedir: options.homedir });
  if (!safety.ok) {
    return { canceled: false, rejected: true, rootPath, reason: safety.reason };
  }
  return { canceled: false, rootPath };
}

export async function openWorkspaceFolder(payload: WorkspaceOpenFolderPayload, deps: WorkspaceOpenFolderDeps): Promise<unknown> {
  const rawRootPath = String(payload.rootPath || "").trim();
  if (!rawRootPath) {
    throw new Error("rootPath is required");
  }
  const rootPath = path.resolve(rawRootPath);
  if (deps.selectedRootPaths && !deps.selectedRootPaths.has(rootPath)) {
    throw new Error("Workspace folder must be selected with native picker first");
  }

  // 防御纵深：真正落盘的入口再校验一次危险目录（select 之后路径可能被改、或直接调 open）。
  const safety = assessWorkspaceFolderSafety(rootPath, { homedir: deps.homedir });
  if (!safety.ok) {
    throw new Error(safety.reason);
  }

  const hasManifest = hasWorkspaceManifest(rootPath);
  const registration = deps.registration;
  if (registration) {
    const choice = await registration.prepare(rootPath);
    const reject = async (key: RecoveryKey) => {
      await registration.notify?.(recoveryText(key));
      return { canceled: true };
    };
    if (choice.status === "blocked" && choice.copyError) throw choice.copyError;
    if (choice.status === "blocked" && choice.refusal && registration.refused) {
      await registration.refused(choice.refusal);
      return { canceled: true };
    }
    if (choice.status === "unavailable" || choice.status === "blocked") return reject(choice.status);
    if (choice.status === "candidate") {
      if (payload.initialize || choice.item.rootPath !== rootPath || choice.item.state !== "add") return reject("blocked");
      const isSafe = () => registration.isSafe(choice);
      if (!isSafe()) return reject("busy");
      if (!await registration.confirm(choice.item)) return { canceled: true };
      if (!isSafe() || !assessWorkspaceFolderSafety(rootPath, { homedir: deps.homedir }).ok) return reject("changed");
      const result = await choice.commit({ confirmed: true, isSafe });
      if (result.status === "committed") {
        // 位置已登记；同步检查不可用时保留原有凭据，点卡仍会核对实盘。
        await adoptConfirmedFolder(choice.item).catch(() => undefined);
        return { registeredOnly: true };
      }
      return reject(result.status === "backup-failed" ? "failed" : result.status);
    }
    const expectsManifest = choice.status === "existing" && !choice.proof.legacy;
    if (expectsManifest !== hasManifest || (choice.status === "existing" && payload.initialize)
      || hasManifest !== hasWorkspaceManifest(rootPath)
      || !assessWorkspaceFolderSafety(rootPath, { homedir: deps.homedir }).ok) return reject("changed");
    if (choice.status === "existing") {
      // 重选只确认位置。用登记时的路径核对内容，不能走新建的首次确认。
      const settingsRoot = getSettingsRoot();
      const { id, registeredRoot } = choice;
      if (listRegisteredWorkspaceRoots(settingsRoot).get(id) !== registeredRoot) return reject("changed");
      const batch = await inspectProjectsSyncBatch(settingsRoot, [id], {
        rootPathOf: () => registeredRoot, readOnly: choice.readOnly || registeredRoot !== rootPath,
      });
      const rechecked = await registration.prepare(rootPath);
      if (!isDeepStrictEqual(choice, rechecked) || listRegisteredWorkspaceRoots(settingsRoot).get(id) !== registeredRoot) {
        return reject("changed");
      }
      const status = batch[id]?.status;
      return status === "ready" || status === "missing-assets" ? { id } : { registeredOnly: true };
    }
  }
  if (!hasManifest && !payload.initialize) {
    deps.allowInitialization?.();
    throw new Error("Workspace folder is not initialized");
  }
  if (!hasManifest && payload.initialize) {
    // 把「目录是否非空」信号透传给确认回调：非空（已有用户文件）时 UI 应额外提示，
    // 避免在塞满照片/文档的目录里悄悄初始化工作区（IPC 层只给信号，不改 UI）。
    const confirmed = await deps.confirmInitialize?.(rootPath, { isEmpty: safety.isEmpty });
    if (!confirmed) {
      throw new Error("Workspace initialization canceled");
    }
  }

  const record = payload.name ? { rootPath, name: payload.name } : { rootPath };
  return deps.createProject(record);
}

type RecoveryDialogs = {
  showMessageBox: (options: MessageBoxOptions) => Promise<{ response: number }>;
  showOpenDialog: WorkspaceFolderDialog["showOpenDialog"];
  showSaveDialog: (options: SaveDialogOptions) => Promise<{ canceled: boolean; filePath?: string }>;
};

type RegistrationChoice = {
  prepare: (rootPath: string) => Promise<RegistrationInspection>;
  confirm: (item: RecoveryItem) => Promise<boolean>;
  isSafe: (choice: Extract<RegistrationInspection, { status: "candidate" }>) => boolean;
  notify?: (message: string) => Promise<unknown>;
  refused?: (refusal: RegistrationRefusal) => Promise<unknown>;
};

type PickerOwner = { isDestroyed(): boolean; readonly mainFrame: object };
type PickerIntent = { root?: string; phase: "picking" | "open" | "initialize" | "used" };

/** 一次选择只归当前页面；空目录可以且仅可以多走一次初始化确认。 */
export function createWorkspacePicker(input: {
  dialog: Pick<RecoveryDialogs, "showMessageBox" | "showOpenDialog">;
  prepare: RegistrationChoice["prepare"];
  /** 换位置前问：有没有活在跑、这次开过项目没有。 */
  isSafe: (move?: WorkspaceRelocation) => boolean;
  createProject: WorkspaceProjectCreator;
  openPath?: (folder: string) => Promise<unknown>;
}) {
  const picks = new WeakMap<object, PickerIntent>();
  const { dialog, openPath = (folder: string) => shell.openPath(folder) } = input;
  // 这次运行里打开过哪些、当时在哪个文件夹：还在取的片子会接着往那里写。那里还在，重开之前就不能把同一个工程换到别处。
  const opened = new Map<string, string>();
  canvasReadSurfaceRuntime.subscribeCommittedProject(project => {
    if (!project) return;
    try { opened.set(project.projectId, listRegisteredWorkspaceRoots(getSettingsRoot()).get(project.projectId) ?? ""); }
    catch { /* 登记表这一刻读不了，不能连累他打开项目 */ }
  });
  const openedElsewhere = ({ id, rootPath }: RecoveryItem) => {
    const root = opened.get(id);
    return root && path.relative(root, rootPath) !== "" ? root : undefined;
  };
  return {
    async select(owner: PickerOwner): Promise<WorkspaceFolderSelection> {
      const frame = owner.mainFrame;
      const pick: PickerIntent = { phase: "picking" };
      picks.set(frame, pick);
      const selection = await selectWorkspaceFolder(dialog);
      if (owner.isDestroyed() || frame !== owner.mainFrame || picks.get(frame) !== pick) return { canceled: true };
      if (!selection.canceled && !("rejected" in selection)) {
        pick.root = selection.rootPath;
        pick.phase = "open";
      }
      return selection;
    },
    async open(owner: PickerOwner, payload: WorkspaceOpenFolderPayload) {
      const frame = owner.mainFrame;
      const pick = picks.get(frame);
      if (!pick?.root || pick.root !== payload?.rootPath || pick.phase !== (payload.initialize ? "initialize" : "open")) {
        throw new Error("Workspace folder must be selected with native picker first");
      }
      pick.phase = "used";
      const current = () => !owner.isDestroyed() && owner.mainFrame === frame && picks.get(frame) === pick;
      // 读盘要等。等回来时他已经关了窗口、换了页面或另选了一个，就不再弹。
      const page = { showMessageBox: async (options: MessageBoxOptions) => current() ? await dialog.showMessageBox(options) : { response: 0 } };
      // 那个文件夹还在不在，问他之前和他点头之后各看一次；写登记表那一刻只比记着的，不等盘。没看过的、看完又换了地方打开的，都按还在算。
      let gone: string | undefined;
      const look = async (item: RecoveryItem) => {
        const root = openedElsewhere(item);
        gone = root && !await exists(root) ? root : undefined;
      };
      return openWorkspaceFolder(payload, {
        createProject: input.createProject,
        selectedRootPaths: new Set([pick.root]),
        allowInitialization: () => { if (current()) pick.phase = "initialize"; },
        registration: {
          prepare: async root => {
            const choice = await input.prepare(root);
            if (choice.status === "candidate") await look(choice.item);
            return current() ? choice : { status: "blocked" };
          },
          // 库里没有它：只多写一行，不问别的项目忙不忙。库里有、换个位置：全问。
          isSafe: ({ item, relocation }) => current() && (item.previousRoot === undefined ? openedElsewhere(item) === gone : input.isSafe(relocation)),
          confirm: async (item) => {
            if (await ask(page, recoveryText("register"), describeLocation(item), [recoveryText("only")]) !== 1) return false;
            await look(item);
            return true;
          },
          notify: (message) => notice(page, message),
          refused: (refusal) => explainRefusal(page, refusal, openPath),
        },
        confirmInitialize: async (rootPath) =>
          await ask(dialog, desktopT("workspace.initializeTitle"), desktopT("workspace.initializeDetail", { path: rootPath }), [desktopT("common.initialize")]) === 1
          && current() && (await input.prepare(rootPath)).status === "uninitialized" && current(),
      });
    },
  };
}

type RecoveryKey = Extract<DesktopTranslationKey, `workspace.recovery.${string}`> extends `workspace.recovery.${infer K}` ? K : never;
const recoveryText = (key: RecoveryKey,
  args?: Record<string, string | number>) => desktopT(`workspace.recovery.${key}`, args);

function ask(dialog: Pick<RecoveryDialogs, "showMessageBox">, message: string, detail: string, actions: string[]): Promise<number> {
  return dialog.showMessageBox({
    type: "question", message, detail, buttons: [desktopT("common.cancel"), ...actions],
    defaultId: 0, cancelId: 0, noLink: true,
  }).then(({ response }) => response);
}

function notice(dialog: Pick<RecoveryDialogs, "showMessageBox">, message: string, detail = "") {
  return dialog.showMessageBox({ type: "info", message, detail, buttons: [recoveryText("ok")], defaultId: 0, cancelId: 0 });
}

const exists = (folder: string) => fs.promises.access(folder).then(() => true, () => false);
const plain = (value: string) => value.replace(/[\r\n\u202a-\u202e\u2066-\u2069]/gu, " ");

/** 说清为什么没加进来：和库里哪个是同一个、它在哪；或所选文件夹里哪个文件缺了、坏了，并直接带他去看。 */
async function explainRefusal(
  dialog: Pick<RecoveryDialogs, "showMessageBox">, { reason, name, rootPath }: RegistrationRefusal, openPath: (folder: string) => Promise<unknown>,
) {
  const clash = reason === "same-project" || reason === "same-project-gone" || reason === "same-project-offline";
  const args = { name: plain(name), path: plain(rootPath) };
  // .nomi 在访达里默认看不见，直接打开它，他才看得到说的是哪个文件。
  const metadata = path.join(rootPath, ".nomi");
  const target = clash ? undefined : await exists(metadata) ? metadata : await exists(rootPath) ? rootPath : undefined;
  const { response } = await dialog.showMessageBox({
    type: "info", message: recoveryText(clash ? "inLibrary" : "notAdded", args), detail: recoveryText(reason, args),
    buttons: [recoveryText("ok"), ...(target ? [desktopT("workspace.openButton")] : [])], defaultId: 0, cancelId: 0, noLink: true,
  });
  if (target && response === 1) await openPath(target);
}

function describeLocation(item: RecoveryItem): string {
  const source = item.source === "unknown" ? "unknownSource" : item.source;
  const state = item.state === "blocked" ? "blockedItem" : item.state;
  const label = [recoveryText(state), recoveryText(source), plain(item.name)].filter(Boolean).join(" · ");
  const before = item.previousRoot && item.previousRoot !== item.rootPath ? [plain(item.previousRoot) + " →"] : [];
  return [label, ...before, plain(item.rootPath), ...(item.changedVersion ? ["", recoveryText("differs")] : [])].join("\n");
}

// 只接受主目录同卷的普通本地目录。拒绝 UNC、已知云盘和中途改道；归档目标的排他创建归位置主人。
export async function localRecoveryDestination(file: string, home = os.homedir()): Promise<boolean> {
  if (!file || !path.isAbsolute(file) || file !== path.resolve(file) || file.startsWith("\\\\") || home.startsWith("\\\\")) return false;
  const parent = path.dirname(file);
  if (!isPathInside(home, parent)) return false;
  if (path.relative(home, file).split(path.sep).some((name) => /^(?:onedrive|dropbox|icloud|google drive|googledrive|cloudstorage|mobile documents)(?:$|[ -])/i.test(name))) return false;
  for (const root of [process.env.OneDrive, process.env.OneDriveConsumer, process.env.OneDriveCommercial]) {
    if (root && isPathInside(root, parent)) return false;
  }
  try {
    if (findAppOwnedLocation(file)) return false;
    const resolved = await fs.promises.realpath(parent);
    if (path.relative(parent, resolved) !== "") return false;
    const [location, base] = await Promise.all([fs.promises.stat(resolved), fs.promises.stat(home)]);
    if (!location.isDirectory() || location.dev !== base.dev) return false;
    try {
      await fs.promises.lstat(file);
      return false;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "ENOENT";
    }
  } catch {
    return false;
  }
}

type RecoveryBoot = {
  dialog: RecoveryDialogs;
  inspect: () => Promise<RecoveryInspection>;
  isSafe: () => boolean;
  isLocal: (file: string) => boolean | Promise<boolean>;
};

const reviewPageSize = 4;

async function showRecoveryResult(dialog: RecoveryDialogs, backupPath: string, items: RecoveryItem[]) {
  const offline = items.filter((item) => item.state === "missing");
  for (let offset = 0; ; offset += reviewPageSize) {
    const page = offline.slice(offset, offset + reviewPageSize);
    const more = offset + page.length < offline.length;
    const result = await dialog.showMessageBox({
      type: "info", message: recoveryText("result"),
      detail: [backupPath, recoveryText("privacy"), ...page.map(describeLocation)].join("\n\n"),
      buttons: more ? [recoveryText("ok"), recoveryText("moreOffline")] : [recoveryText("ok")],
      defaultId: 0, cancelId: 0, noLink: true,
    });
    if (!more || result.response !== 1) return;
  }
}

async function chooseRecoveryPlan(boot: RecoveryBoot, inspection: Extract<RecoveryInspection, { status: "damaged" }>, backupPath: string) {
  const { dialog, isSafe } = boot;
  const selected: string[] = [];
  const pageSize = reviewPageSize;
  let preview = await inspection.preview([]);
  let offset = 0;
  while (isSafe()) {
    const { items, canCommit } = preview;
    const end = Math.min(offset + pageSize, items.length);
    const more = end < items.length;
    const summary = items.slice(offset, end).map(describeLocation).join("\n\n");
    const back = offset > 0;
    const actions = [
      ...(more || canCommit ? ["next" as const] : []),
      ...(back ? ["back" as const] : []),
      "choose" as const,
      ...(selected.length ? ["undo" as const] : []),
    ];
    const choice = await ask(dialog,
      items.length ? recoveryText("preview", { from: offset + 1, to: end, count: items.length }) : recoveryText(canCommit ? "empty" : "blocked"),
      [summary, !canCommit && items.length ? recoveryText("blocked") : ""].filter(Boolean).join("\n\n"),
      actions.map((key) => recoveryText(key)));
    if (!isSafe() || !choice) return;
    switch (actions[choice - 1]) {
      case "back": offset -= pageSize; continue;
      case "next": {
        if (more) { offset = end; continue; }
        if (!canCommit) return;
        const confirm = await ask(dialog, recoveryText(items.length ? "apply" : "startEmpty", { count: items.length }),
          recoveryText("privacy") + "\n" + backupPath, [recoveryText(items.length ? "confirm" : "start")]);
        if (confirm !== 1 || !isSafe()) return;
        if (!await boot.isLocal(backupPath)) return "backup-failed";
        if (!isSafe()) return;
        const { status } = await preview.commit({ backupPath, confirmed: true, ...(!items.length ? { startEmpty: true } : {}), isSafe });
        if (status !== "committed") return status;
        await showRecoveryResult(dialog, backupPath, items);
        return;
      }
      case "choose": {
        const selectedFolder = await selectWorkspaceFolder(dialog, { existingOnly: true });
        if (selectedFolder.canceled) continue;
        if ("rejected" in selectedFolder) { await notice(dialog, recoveryText("blocked")); continue; }
        if (!selected.includes(selectedFolder.rootPath)) selected.push(selectedFolder.rootPath);
        break;
      }
      case "undo": selected.pop(); break;
      default: return;
    }
    if (!isSafe()) return;
    offset = 0;
    preview = await inspection.preview([...selected]);
  }
}

/** 首窗前的显式动作。选文件名、浏览和取消均不写；提交后从不自动重放。 */
export async function recoverLibraryAtStartup(boot: RecoveryBoot): Promise<void> {
  const { dialog, isSafe } = boot;
  try {
    while (isSafe()) {
      const inspection = await boot.inspect();
      if (!isSafe() || inspection.status === "healthy") return;
      const damaged = inspection.status === "damaged";
      const action = await ask(dialog, recoveryText(inspection.status), damaged ? recoveryText("offer") : "",
        damaged ? [recoveryText("retry"), recoveryText("find")] : [recoveryText("retry")]);
      if (action === 1) continue;
      if (inspection.status !== "damaged" || action !== 2 || !isSafe()) return;
      const target = await dialog.showSaveDialog({
        title: recoveryText("save"), message: recoveryText("privacy"), defaultPath: path.join(os.homedir(), "Nomi-project-list.json"),
        properties: ["dontAddToRecent"],
      });
      if (target.canceled || !target.filePath || !isSafe()) return;
      const file = target.filePath;
      const local = await boot.isLocal(file);
      if (!isSafe()) return;
      const status = local ? await chooseRecoveryPlan(boot, inspection, file) : "backup-failed";
      if (!status) return;
      await notice(dialog, recoveryText(status === "backup-failed" ? "failed" : status), status === "unverified" ? file : "");
      if (status === "unverified" || status === "blocked" || status === "unavailable") return;
    }
  } catch {
    // 对话框或检查失败不能触发 main 的启动失败退出，也不泄露文件系统错误。
    await notice(dialog, recoveryText("unavailable")).catch(() => undefined);
  }
}
