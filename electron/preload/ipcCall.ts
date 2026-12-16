/**
 * preload 侧共用的 IPC 工具。
 *
 * 从 electron/preload.ts 抽出来（R9：preload.ts 顶着 800 行硬上限）。
 * 拆封实现在 shared/contracts/ipcResult，preload 与渲染层共读，不保留第二份实现。
 */
import { ipcRenderer } from "electron";
import type { RendererLogEntry } from "../shared/contracts/rendererLog";

import { unwrapIpcResult, type IpcResult } from '../shared/contracts/ipcResult'
export { unwrapIpcResult, type IpcResult } from '../shared/contracts/ipcResult'

export function invokeSync<T>(channel: string, ...args: unknown[]): T {
  return unwrapIpcResult(ipcRenderer.sendSync(channel, ...args) as IpcResult<T>, channel);
}

/**
 * 设置区里绝大多数条目是**同一种形状**：一条读、一条写、写完回读归一后的值。
 * 这里把那一种形状收成一处，理由不是省行数，是让「多一个偏好」只需要写一行、
 * 不可能写出「读的是 A、写的是 B」那种手抄错位。两条频道名仍然逐字写出来
 * （不拼字符串）——频道名是跨进程合同，grep 得到才追得动。
 */
export function getSetChannels(getChannel: string, setChannel: string) {
  return {
    get: () => ipcRenderer.invoke(getChannel),
    set: (payload: unknown) => ipcRenderer.invoke(setChannel, payload),
  };
}

/** 同一窗口的多个消费者共享一份主进程订阅。先装本地监听，再登记，以免漏掉首个事件。 */
export function taskEventSubscription<T>(
  channel: string,
  subscribe: (enabled: boolean, projectId: string) => Promise<unknown>,
  projectOf?: (event: T) => string,
) {
  const counts = new Map<string, number>();
  function toggle(enabled: boolean, projectId: string) {
    void subscribe(enabled, projectId).catch(error => {
      ipcRenderer.send("nomi:log:renderer", {
        level: "warn", event: "task-subscription-failed", fields: { channel, enabled },
        error: { name: "Error", message: String(error) },
      } satisfies RendererLogEntry);
    });
  }
  return (callback: (event: T) => void, projectId = "") => {
    const listener = (_event: unknown, payload: T) => {
      if (!projectOf || projectOf(payload) === projectId) callback(payload);
    };
    ipcRenderer.on(channel, listener);
    const count = counts.get(projectId) ?? 0;
    counts.set(projectId, count + 1);
    if (count === 0) toggle(true, projectId);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      ipcRenderer.removeListener(channel, listener);
      const remaining = counts.get(projectId)! - 1;
      if (remaining) counts.set(projectId, remaining);
      else {
        counts.delete(projectId);
        toggle(false, projectId);
      }
    };
  };
}
