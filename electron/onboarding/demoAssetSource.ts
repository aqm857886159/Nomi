// 随包引导示例图的字节来源——引导 seed 与「项目里旧的构建产物地址 → 项目资产」迁移共用这一处读盘。
//
// 目录由主进程在 registerAssetsIpc 里登记（= app.getAppPath()/resources/onboarding-demo）：这一层被工作区
// 清单事务引用，不能自己去 import electron 的 app。登记的是**解析函数**，用到时才取路径——注册本身不碰 app，
// 否则 registerAssetsIpc 会平白多出「注册那一刻就要有 Electron app」的依赖。没登记（单测 / 纯 Node 进程）时
// 读不到，调用方按「找不回」处理。
import fs from "node:fs";
import path from "node:path";

import { FIRST_FILM_FILE_NAMES } from "../shared/firstFilm";
import { DEMO_ASSET_FILE_NAMES } from "../shared/onboardingDemoAssets";

let resolveSourceDir: (() => string) | null = null;

export function registerOnboardingDemoAssetSourceDir(resolve: (() => string) | null): void {
  resolveSourceDir = resolve;
}

/** 随包 `resources/onboarding-demo` 目录；单测未注册主进程 app 路径时回退到仓库/打包根相对目录。 */
export function resolveOnboardingDemoAssetSourceDir(): string {
  return resolveSourceDir ? resolveSourceDir() : path.resolve(__dirname, "../../resources/onboarding-demo");
}

/** 只认清单里的文件名，不接受任意路径拼进来。 */
function demoAssetPath(fileName: string): string | null {
  return resolveSourceDir && DEMO_ASSET_FILE_NAMES.has(fileName) ? path.join(resolveSourceDir(), fileName) : null;
}

/** 列卡不占用项目写锁，也不在主线程同步读图片。 */
export async function readOnboardingDemoPreview(fileName: string): Promise<string | null> {
  try {
    const file = demoAssetPath(fileName);
    return file ? `data:image/jpeg;base64,${await fs.promises.readFile(file, "base64")}` : null;
  } catch {
    return null;
  }
}

export function readOnboardingDemoAssetBytes(fileName: string): Buffer | null {
  try {
    const file = demoAssetPath(fileName);
    return file ? fs.readFileSync(file) : null;
  } catch {
    return null;
  }
}

/** 随包片子的目录，与示例图同在 `resources/` 下。 */
export function resolveFirstFilmSourceDir(): string {
  return path.join(path.dirname(resolveOnboardingDemoAssetSourceDir()), "first-film");
}

/** 片子的画面、配乐和产品图。随包文件读不到就是安装坏了，照实抛出去，不拿半条片子顶替。 */
export function readFirstFilmBytes(fileName: string): Buffer {
  if (!FIRST_FILM_FILE_NAMES.has(fileName)) throw new Error(`unknown first film file: ${fileName}`);
  return fs.readFileSync(path.join(resolveFirstFilmSourceDir(), fileName));
}
