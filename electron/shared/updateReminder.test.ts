import { describe, expect, it } from "vitest";
import {
  beginUpdaterActivity,
  canAutoCheckAfterEarlyAccess,
  dialogDigest,
  finishUpdaterActivity,
  INITIAL_UPDATER_RUNTIME,
  isAutoCheckBusy,
  isUpdaterDetailState,
  isUpdaterRunWithdrawn,
  reduceUpdaterState,
  UPDATER_INITIAL_STATE,
  updaterEventPolicy,
  updaterFailureSurface,
  updaterRetryAction,
  withdrawUpdaterActivity,
  type VersionNotes,
} from "./updateReminder";

const digest = (title: string | null, heading: string, items: string[], hidden = 0) => ({ title, groups: [{ heading, items }], hiddenGroups: hidden });
const notes = (version: string, zh: ReturnType<typeof digest>, en: ReturnType<typeof digest>): VersionNotes => ({ version, zh, en, platforms: null });

describe("reduceUpdaterState", () => {
  it("checking 重置为干净检查态", () => {
    const dirty = { ...UPDATER_INITIAL_STATE, phase: "error" as const, errorMessage: "旧错误", errorStage: "download" as const, percent: 40 };
    expect(reduceUpdaterState(dirty, { type: "checking" })).toEqual({ ...UPDATER_INITIAL_STATE, phase: "checking" });
  });

  it("available 带出版本号、说明、安装包大小和完整说明地址", () => {
    const next = reduceUpdaterState(UPDATER_INITIAL_STATE, { type: "available", version: "0.11.0", notes: [], sizeBytes: 1024, releaseUrl: "https://x/y" });
    expect(next).toMatchObject({ phase: "available", latestVersion: "0.11.0", sizeBytes: 1024, releaseUrl: "https://x/y" });
  });

  it("progress 累进到 downloading；downloaded 把百分比补满并保留版本说明", () => {
    const avail = reduceUpdaterState(UPDATER_INITIAL_STATE, {
      type: "available",
      version: "0.11.0",
      notes: [notes("0.11.0", digest("z", "g", ["a"]), digest("e", "g", ["a"]))],
      sizeBytes: null,
      releaseUrl: null,
    });
    const downloading = reduceUpdaterState(avail, { type: "progress", percent: 87 });
    expect(downloading).toMatchObject({ phase: "downloading", percent: 87 });
    const done = reduceUpdaterState(downloading, { type: "downloaded", version: "0.11.0" });
    expect(done).toMatchObject({ phase: "downloaded", percent: 100, latestVersion: "0.11.0" });
    expect(done.notes).toHaveLength(1);
  });

  it("下载失败保留版本与说明（重试直接重下，不用先重新检查），并记下是哪一步、什么原因", () => {
    const avail = reduceUpdaterState(UPDATER_INITIAL_STATE, { type: "available", version: "0.11.0", notes: [], sizeBytes: null, releaseUrl: null });
    const failed = reduceUpdaterState(reduceUpdaterState(avail, { type: "progress", percent: 30 }), { type: "error", message: "ENOTFOUND", stage: "download", reason: "offline" });
    expect(failed).toMatchObject({ phase: "error", latestVersion: "0.11.0", errorStage: "download", errorReason: "offline", errorMessage: "ENOTFOUND" });
  });

  it("up-to-date 不残留上一次的版本号", () => {
    const had = reduceUpdaterState(UPDATER_INITIAL_STATE, { type: "available", version: "0.11.0", notes: [], sizeBytes: null, releaseUrl: null });
    expect(reduceUpdaterState(had, { type: "up-to-date" })).toEqual({ ...UPDATER_INITIAL_STATE, phase: "up-to-date" });
  });
});

describe("dialogDigest", () => {
  const v1 = notes("0.24.0", digest("新标题", "新分组", ["甲"]), digest("New title", "New group", ["A"]));
  const v0 = notes("0.23.1", digest("旧标题", "旧分组", ["乙"], 2), digest(null, "Old group", ["B"]));

  it("只取当前语言；跳了几版就从新到旧接起来，标题取最新一版", () => {
    const zh = dialogDigest([v0, v1], "zh");
    expect(zh.title).toBe("新标题");
    expect(zh.groups.map((group) => group.heading)).toEqual(["新分组", "旧分组"]);
    expect(dialogDigest([v1, v0], "en").title).toBe("New title");
  });

  it("超出 4 组的并进「还有 N 组」", () => {
    const many = notes(
      "0.25.0",
      { title: "t", groups: [1, 2, 3, 4, 5].map((n) => ({ heading: `g${n}`, items: ["x"] })), hiddenGroups: 0 },
      { title: null, groups: [], hiddenGroups: 0 },
    );
    const result = dialogDigest([many], "zh");
    expect(result.groups).toHaveLength(4);
    expect(result.hiddenGroups).toBe(1);
  });

  it("没有可用摘要 → 空分组（界面只显示版本号和完整说明链接）", () => {
    expect(dialogDigest([], "zh")).toEqual({ title: null, groups: [], hiddenGroups: 0 });
  });
});

describe("唯一主人决策：重试动作、界面详情与主进程运行态", () => {
  it("updaterRetryAction：按阶段与平台能力唯一决定重试做什么，未签名平台绝不走软件内下载", () => {
    expect(updaterRetryAction({ errorStage: null }, true)).toBe("check");
    expect(updaterRetryAction({ errorStage: "check" }, true)).toBe("check");
    expect(updaterRetryAction({ errorStage: "download" }, true)).toBe("download");
    expect(updaterRetryAction({ errorStage: "download" }, false)).toBe("open-download");
    expect(updaterRetryAction({ errorStage: "open-download" }, false)).toBe("open-download");
    expect(updaterRetryAction({ errorStage: "open-download" }, true)).toBe("open-download");
    expect(updaterRetryAction({ errorStage: "install" }, true)).toBe("install");
  });

  it("isUpdaterDetailState / updaterFailureSurface / canAutoCheckAfterEarlyAccess 对 open-download 一致收口", () => {
    expect(updaterFailureSurface("check")).toBe("check");
    expect(updaterFailureSurface(null)).toBe("check");
    expect(updaterFailureSurface("download")).toBe("download");
    expect(updaterFailureSurface("open-download")).toBe("download");
    expect(updaterFailureSurface("install")).toBe("install");

    expect(isUpdaterDetailState({ phase: "error", errorStage: "check" })).toBe(false);
    expect(isUpdaterDetailState({ phase: "error", errorStage: "download" })).toBe(true);
    expect(isUpdaterDetailState({ phase: "error", errorStage: "open-download" })).toBe(true);
    expect(isUpdaterDetailState({ phase: "error", errorStage: "install" })).toBe(true);

    expect(canAutoCheckAfterEarlyAccess({ phase: "idle", errorStage: null })).toBe(true);
    expect(canAutoCheckAfterEarlyAccess({ phase: "up-to-date", errorStage: null })).toBe(true);
    expect(canAutoCheckAfterEarlyAccess({ phase: "error", errorStage: "check" })).toBe(true);
    expect(canAutoCheckAfterEarlyAccess({ phase: "checking", errorStage: null })).toBe(false);
    expect(canAutoCheckAfterEarlyAccess({ phase: "available", errorStage: null })).toBe(false);
    expect(canAutoCheckAfterEarlyAccess({ phase: "error", errorStage: "open-download" })).toBe(false);
  });

  it("UpdaterRuntime：runId 隔离并发结束，撤回后旧下载失活，后台任务报错绝不上屏", () => {
    const silent = beginUpdaterActivity(INITIAL_UPDATER_RUNTIME, "silent-check");
    expect(updaterEventPolicy(silent.runtime).errorStage).toBeNull();
    expect(updaterEventPolicy(silent.runtime).broadcastCheckLifecycle).toBe(false);
    expect(isAutoCheckBusy(silent.runtime, { phase: "idle" })).toBe(true);

    // 静默检查未结束时启动手动检查：旧静默检查结束不得覆盖新手动检查。
    const manual = beginUpdaterActivity(silent.runtime, "manual-check");
    const afterSilentEnds = finishUpdaterActivity(manual.runtime, silent.runId);
    expect(afterSilentEnds.activity).toEqual({ kind: "manual-check", runId: manual.runId });
    expect(updaterEventPolicy(afterSilentEnds).errorStage).toBe("check");

    const idle = finishUpdaterActivity(afterSilentEnds, manual.runId);
    expect(idle.activity).toEqual({ kind: "idle" });
    expect(isAutoCheckBusy(idle, { phase: "downloaded" })).toBe(true);
    expect(isAutoCheckBusy(idle, { phase: "available" })).toBe(false);

    // 下载被撤回后立刻开始新下载：旧 runId 持续判定为已撤回，新 runId 正常收进度。
    const dl1 = beginUpdaterActivity(idle, "download");
    const withdrawn = withdrawUpdaterActivity(dl1.runtime);
    expect(isUpdaterRunWithdrawn(withdrawn, dl1.runId)).toBe(true);
    expect(updaterEventPolicy(withdrawn).acceptDownloaded).toBe(false);
    const dl2 = beginUpdaterActivity(withdrawn, "download");
    expect(isUpdaterRunWithdrawn(dl2.runtime, dl1.runId)).toBe(true);
    expect(isUpdaterRunWithdrawn(dl2.runtime, dl2.runId)).toBe(false);
    expect(updaterEventPolicy(dl2.runtime).broadcastProgress).toBe(true);

    // 后台缓存核对期间禁止对外广播进度、下载完成与错误。
    const prep = beginUpdaterActivity(idle, "prepare-cached");
    expect(updaterEventPolicy(prep.runtime)).toMatchObject({
      broadcastCheckLifecycle: false,
      broadcastAvailable: false,
      broadcastProgress: false,
      acceptDownloaded: true,
      broadcastDownloaded: false,
      errorStage: null,
    });
  });
});
