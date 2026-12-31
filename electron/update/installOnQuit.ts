// 装更新只有这一处：退出的最后一步，别的都存好、关干净以后才起安装程序。
//
// 「重启以更新」和「退出时顺手装」是同一条路，只差退出以后要不要再打开。用户点「重启」就是一次正常退出
// （照常存盘、收尾），走到最后一步静默装；装完由安装程序重新打开。安装程序一起来，几秒内就会强关还在跑的 Nomi，
// 所以它前面不能有没收尾的事，它后面也不能再有事（退出的主人只给这一个末位，electron/quitTeardown.ts）。
// 系统关机 / 登出这类无人值守退出走不到这里。
import type { QuitFinalStep } from "../quitTeardown";

const INSTALL_TIMEOUT_MS = 1500;

/** electron-updater 真正用到的那几样；mac 的更新器没有 install（未签名，走手动下载）。 */
export type UpdaterInstaller = {
  install?: (isSilent: boolean, isForceRunAfter: boolean) => boolean;
  once(event: "error", listener: () => void): unknown;
};

type InstallOnQuitDeps = {
  setFinalStep: (step: QuitFinalStep | null) => void;
  getUpdater: () => UpdaterInstaller | null;
  /** 有活没干完就不装，留着等下次退出；判不准按忙算。 */
  isBusy: () => boolean;
  onAttempt: (started: boolean) => void;
};

export type InstallOnQuit = {
  /** 用户同意更新（点了下载）。 */
  consent(): void;
  /** 下载完成：之后的正常退出会装。 */
  markDownloaded(): void;
  /** 下载失败 / 取消 / 这一版被停住：撤销同意，退出时什么都不做。 */
  revoke(): void;
  isDownloaded(): boolean;
};

export function createInstallOnQuit(deps: InstallOnQuitDeps): InstallOnQuit {
  let downloaded = false;

  const run: QuitFinalStep["run"] = async (reopen, handOver) => {
    if (!downloaded || deps.isBusy()) return;
    const updater = deps.getUpdater();
    let started: boolean;
    updater?.once("error", () => { started = false; });
    try {
      started = updater?.install?.(true, reopen) ?? false;
      handOver(started);
      // 要管理员点头的那种，库是第一下没起来、紧接着换个办法再起；等它这一下过完再退，别把它掐掉。
      if (started) await new Promise((resolve) => { setImmediate(resolve); });
    } catch {
      started = false;
    }
    handOver(started);
    deps.onAttempt(started);
    if (!started) throw new Error("update installer did not start");
  };

  return {
    consent: () => deps.setFinalStep({ name: "update-install-on-quit", run, timeoutMs: INSTALL_TIMEOUT_MS }),
    markDownloaded() { downloaded = true; },
    revoke() {
      deps.setFinalStep(null);
      downloaded = false;
    },
    isDownloaded: () => downloaded,
  };
}
