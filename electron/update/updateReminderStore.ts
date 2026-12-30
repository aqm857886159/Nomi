// 更新提醒要跨重启记住的两件事：哪个热修横幅已 ✕、更新后第一次打开要出的那张卡。
// 状态正本在主进程（本文件）；渲染层只读快照、通过 IPC 请求 ✕，不各自存一份。
// 落盘走配置读写原语（读不出来就不盖、坏文件留底），文件在 settings 根下。
import path from "node:path";
import { readConfigFileOrDefault, writeConfigFileAtomic } from "../configFileStore";
import { isJsonRecord } from "../jsonUtils";
import { logWarn } from "../logging/logger";
import { getSettingsRoot } from "../settings/settingsRoot";
import { compareVersions, type UpdateReminderMemory, type UpdatedCardData, type VersionNotes } from "../shared/updateReminder";

const FILE_NAME = "update-reminder.json";
const MAX_DISMISSED = 20;

type Pending = Readonly<{ fromVersion: string; toVersion: string; notes: readonly VersionNotes[] }>;

/** 同意更新且已下载好、还没装上的那一版：下次启动时据此重新设好「退出时安装」。 */
type PendingInstall = Readonly<{ version: string; file: string }>;

type Persisted = {
  version: 1;
  lastRunVersion: string | null;
  dismissedBanners: string[];
  /** 用户同意更新（点了下载 / 去官网）那一刻记下的「从哪版到哪版 + 说明」，装好后第一次启动用来出卡。 */
  pending: Pending | null;
  updatedCard: UpdatedCardData | null;
  pendingInstall: PendingInstall | null;
  earlyAccess: boolean;
  rollbackVersion: string | null;
};

const EMPTY: Persisted = { version: 1, lastRunVersion: null, dismissedBanners: [], pending: null, updatedCard: null, pendingInstall: null, earlyAccess: false, rollbackVersion: null };

function isPersisted(value: unknown): boolean {
  return isJsonRecord(value) && value.version === 1;
}

export type UpdateReminderStore = {
  memory(): UpdateReminderMemory;
  rememberPending(pending: Pending): void;
  /** 已下载好（用户已同意）的目标版本与安装包缓存路径。 */
  rememberDownloaded(install: PendingInstall): void;
  /** 上次没装上的那一版；当前版本已经到了目标版本时是 null（启动时已清掉）。 */
  pendingInstall(): PendingInstall | null;
  /** 同意更新时记下的各版本说明（恢复「上次没装上」的界面时用）。 */
  pendingNotes(): readonly VersionNotes[];
  clearPendingInstall(): void;
  dismissBanner(version: string): UpdateReminderMemory;
  dismissUpdatedCard(): UpdateReminderMemory;
  setEarlyAccess(enabled: boolean): UpdateReminderMemory;
};

/**
 * 启动时调用一次：当前版本比上次运行的新 → 生成「已更新」卡（说明取同意更新时记下的那份，
 * 没记（比如 Mac 用户自己在官网下的）就只有版本号）；然后把「上次运行版本」推到当前版本。
 */
export function openUpdateReminderStore(currentVersion: string, filePath: string = path.join(getSettingsRoot(), FILE_NAME), onUpgrade?: () => void): UpdateReminderStore {
  const loaded = readConfigFileOrDefault<Persisted>(filePath, () => EMPTY, isPersisted);
  let data: Persisted = { ...EMPTY, ...loaded, dismissedBanners: [...(loaded.dismissedBanners ?? [])] };

  const memory = (): UpdateReminderMemory => ({
    dismissedBanners: data.dismissedBanners, updatedCard: data.updatedCard,
    earlyAccess: data.earlyAccess, rollbackVersion: data.rollbackVersion,
  });
  const save = (changes: Partial<Persisted>): UpdateReminderMemory => {
    const next = { ...data, ...changes };
    try {
      writeConfigFileAtomic(filePath, next);
    } catch (error) {
      // 提醒可只在本次生效。抢先体验决定能否跳过放量，写失败不能当成已保存。
      logWarn("update", "reminder-store-write-failed", undefined, error);
      if (changes.earlyAccess !== undefined) throw new Error("reminder-store-write-failed", { cause: error });
    }
    data = next;
    return memory();
  };

  if (data.lastRunVersion && compareVersions(currentVersion, data.lastRunVersion) > 0) {
    const from = data.lastRunVersion;
    const pending = data.pending && data.pending.toVersion === currentVersion ? data.pending : null;
    save({
      updatedCard: {
        fromVersion: from,
        toVersion: currentVersion,
        notes: (pending?.notes ?? []).filter((entry) => compareVersions(entry.version, from) > 0 && compareVersions(entry.version, currentVersion) <= 0),
      },
      pending: null,
      lastRunVersion: currentVersion,
      rollbackVersion: data.earlyAccess ? from : null,
    });
    onUpgrade?.();
  } else if (data.lastRunVersion && compareVersions(currentVersion, data.lastRunVersion) < 0) {
    // 退回了旧版：新版的卡不再出；以后再升上去，照样算一次更新。
    save({ lastRunVersion: currentVersion, updatedCard: null, pending: null, rollbackVersion: null });
  } else if (!data.lastRunVersion) {
    save({ lastRunVersion: currentVersion });
  }

  // 版本已经到了目标版本：装成功了，这条记录没用了。
  if (data.pendingInstall && compareVersions(currentVersion, data.pendingInstall.version) >= 0) save({ pendingInstall: null });

  return {
    memory,
    rememberPending: (pending) => { save({ pending }); },
    rememberDownloaded: (pendingInstall) => { save({ pendingInstall }); },
    pendingInstall: () => data.pendingInstall,
    pendingNotes: () => data.pending?.notes ?? [],
    clearPendingInstall: () => { save({ pendingInstall: null }); },
    dismissBanner: (version) => save(data.dismissedBanners.includes(version)
      ? {} : { dismissedBanners: [...data.dismissedBanners, version].slice(-MAX_DISMISSED) }),
    dismissUpdatedCard: () => save({ updatedCard: null }),
    setEarlyAccess: (earlyAccess) => save({ earlyAccess }),
  };
}
