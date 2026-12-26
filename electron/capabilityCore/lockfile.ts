// 桌面进程按项目库写入和清理实例广告。读取和校验由 mcpInstanceBoot 负责。
import fs from 'node:fs'
import path from 'node:path'
import { writeJsonFileAtomic } from '../jsonFile'
import { ensureDir } from '../runtimePaths'
import { capabilityCoreDir } from './security'
import { instanceAdvertFileName, type InstanceAdvertisement } from './instanceAdvert'

/** 广告文件的绝对路径。传入库根 + 是否默认 → 命名空间文件名（默认库回退 instance.json）。 */
function instancePath(projectsRoot: string, isDefault: boolean): string {
  return path.join(capabilityCoreDir(), instanceAdvertFileName(projectsRoot, isDefault))
}

/** 运行中的 app 写实例广告（启动 RPC 后调）。文件名据广告自身的 projectsRoot + isDefault 派生。 */
export function writeInstanceAdvertisement(advertisement: InstanceAdvertisement, isDefault: boolean): void {
  ensureDir(capabilityCoreDir())
  writeJsonFileAtomic(instancePath(advertisement.projectsRoot, isDefault), advertisement)
}

/** app 退出时清掉广告（best-effort，不抛——退出路径绝不卡）。清的是这个实例自己那份（同命名空间文件名）。 */
export function clearInstanceAdvertisement(projectsRoot: string, isDefault: boolean): void {
  try {
    fs.rmSync(instancePath(projectsRoot, isDefault), { force: true })
  } catch {
    /* 退出清理失败无所谓：下次读会做 pid 存活校验兜底 */
  }
}
