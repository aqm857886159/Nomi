// Agent lane · 失败原因的**机器码**（中立契约层，electron-free：主进程 throw、渲染层显示都要引）。
//
// 为什么要它（root-cause，2026-09-11 用户真机截图：Agent 面板顶部飘出一行红色英文原文
// 「The agent is opening a conversation. Try again after it opens.」）：
//
//   主进程在 laneIpc 的 catch 里把 `error.message` **原样**当成 `message` 送过桥；渲染层
//   `checked()` 又把它重新包成 `new Error(result.message)`、丢掉同一份结果里**已经带着的**
//   `code`；最后 `friendlyError` 在分类表里找不到这句英文散句，就把它当「服务商原话」印进了
//   那条红色横幅。三层各自只做了一点点「转手」，合起来就是「主进程的内部不变量断言变成了
//   用户界面文案」。
//
//   `check:i18n` 拦不住它，是因为那条门岗在 electron/ 侧只扫**中文**——写中文 throw 会红，
//   写英文 throw 反而安全。等于把「别让原文漏出去」这条规矩教成了「换成英文就行」。
//
// 解法（最早共享边界）：桥上本来就有 `code` 这一格，把它从 `string` 收紧成**枚举**，让
//   ① 主进程负责把每一种失败判成一个码（`laneErrorCodeOf`）；
//   ② 渲染层**只读码**、按 `LANE_ERROR_TEXT_KEY[code]` 取本地化文案（诊断串只进日志/技术详情）。
//   码不随人话翻译而变，人话不再穿过进程边界。
//
// 与 `nomiErrorCodes.ts` 的分工：那份管**生成域**里「供应商/素材」那一族（码嵌在 message 里
// 穿透 IPC rejection）；这份管**对话域**里 lane 命令的成败（桥的返回值本来就是结构化对象，
// 不需要往字符串里塞标记）。两者都不做「按人话子串分类」。

import { LANE_ERROR_CODES, type LaneErrorCode } from "../observability/errorTaxonomy";

const CODE_SET: ReadonlySet<string> = new Set(LANE_ERROR_CODES)

export function isLaneErrorCode(value: unknown): value is LaneErrorCode {
  return typeof value === 'string' && CODE_SET.has(value)
}

/**
 * 「这串文本是一个机器码，不是一句给人看的话」。
 *
 * 判据是**形状**（无空白、小写字母/数字/`_-.`），不是子串匹配：一句英文/中文散句永远不满足它，
 * 所以这条规则不会随文案改动而漂。渲染层用它来决定「这串能不能进日志当诊断信息」——
 * 但**任何**情况下它都不会被当成界面文案。
 */
export function looksLikeMachineCode(message: string): boolean {
  return /^[a-z][a-z0-9_.-]*$/.test(message.trim())
}

/**
 * 主进程侧：把抛出来的任意东西判成一个码。
 *
 * 三档，从确定到兜底：
 *   ① 错误对象自己带 `code`（如 `LaneCommandError`）→ 认它；
 *   ② message 恰好是一个已登记的码（仓库里几十处 `throw new Error('agent_lane_workspace_stale')`
 *      就是这么写的）→ 认它；
 *   ③ 其余一律 `agent_lane_execute_failed`。**兜底档的 message 不许进界面**——它可能是
 *      一句内部不变量断言、也可能是第三方栈里的任意文本，两者都不是用户能据以行动的事实。
 */
export function laneErrorCodeOf(error: unknown): LaneErrorCode {
  const carried = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined
  if (isLaneErrorCode(carried)) return carried
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  const trimmed = message.trim()
  if (isLaneErrorCode(trimmed)) return trimmed
  return 'agent_lane_execute_failed'
}
