// 更新状态的唯一持有者：主进程在这里用共享 reducer 记下「现在到哪一步」与当前运行态，同时广播给所有窗口。
// 渲染层窗口晚于事件打开（比如项目库页在新版被发现之后才挂载）时，用快照补上，不靠重放事件。
import { BrowserWindow } from "electron";
import {
  beginUpdaterActivity,
  finishUpdaterActivity,
  INITIAL_UPDATER_RUNTIME,
  isAutoCheckBusy,
  isUpdaterRunWithdrawn,
  reduceUpdaterState,
  UPDATER_INITIAL_STATE,
  updaterEventPolicy,
  withdrawUpdaterActivity,
  type UpdateEvent,
  type UpdaterActivityKind,
  type UpdaterEventPolicy,
  type UpdaterRuntime,
  type UpdaterState,
} from "../shared/updateReminder";

const UPDATE_EVENT_CHANNEL = "nomi:update:event";

let state: UpdaterState = UPDATER_INITIAL_STATE;
let runtime: UpdaterRuntime = INITIAL_UPDATER_RUNTIME;

export function currentUpdaterState(): UpdaterState {
  return state;
}

export function currentUpdaterRuntime(): UpdaterRuntime {
  return runtime;
}

export function beginUpdaterRun(kind: UpdaterActivityKind): number {
  const next = beginUpdaterActivity(runtime, kind);
  runtime = next.runtime;
  return next.runId;
}

export function finishUpdaterRun(runId: number): void {
  runtime = finishUpdaterActivity(runtime, runId);
}

export function withdrawUpdaterRun(): void {
  runtime = withdrawUpdaterActivity(runtime);
}

export function isUpdaterRunWithdrawnNow(runId: number): boolean {
  return isUpdaterRunWithdrawn(runtime, runId);
}

export function isAutoCheckBlocked(): boolean {
  return isAutoCheckBusy(runtime, state);
}

export function currentUpdaterEventPolicy(): UpdaterEventPolicy {
  return updaterEventPolicy(runtime);
}

export function publishUpdateEvent(event: UpdateEvent): void {
  state = reduceUpdaterState(state, event);
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(UPDATE_EVENT_CHANNEL, event);
  }
}
