/** 自动另存：设置页看到的样子，和每次另存回来的结果。主进程、preload、渲染层同引这一份。 */
export type AutoSavePrefs = { enabled: boolean; dir: string };

/** folderMissing 是主进程这一刻查出来的，不存盘：文件夹放回来，下一次打开就不缺了。 */
export type AutoSaveSettings = AutoSavePrefs & { folderMissing: boolean };

export type AutoSaveOutcome =
  | { ok: true; path: string }
  /** off = 没开或还没选文件夹；另外两样要说给用户听。 */
  | { ok: false; reason: "off" | "folder-missing" | "failed" };
