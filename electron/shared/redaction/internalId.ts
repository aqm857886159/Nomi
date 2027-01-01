// 共享的内部编号识别器（零依赖 TypeScript，随 electron/tsconfig.json 编译至 dist-electron/shared/redaction/internalId.js）：
// 渲染层测试（residentToolText.ts）、主进程回执（generateOutcomeReceipt.ts / laneExtendedDesktopPorts.ts）
// 与真实走查监视器（outcomeText.mjs，经 tsx/cjs/api 同源加载）只认这一处，不各自维护一份正则清单（P0/P1 单源真源）。
// 仅用于提示和评测中的 UUID v4 识别，图数据里的节点 id 可以是任何旧格式。
export const NODE_UUID_SOURCE = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}'

const INTERNAL_ID_PATTERNS: readonly RegExp[] = [
  /\b(?:apimart|kie)\/[a-z0-9][\w.-]*/i,
  /\bcand-op-[\w-]+/,
  /\bgen-v2-[\w-]+/,
  /\b(?:(?:op|shot|node)-)?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/i,
  /\b(?:op|shot|node)-(?!(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?:\b|-))[0-9a-f]{8}(?:-\d+)?(?!-)(?!\.[A-Za-z0-9])\b/i,
  /\[nomi-classified:/,
]

/**
 * 在用户可见文本中检测内部标识形状（供应商路由键、候选/事务/操作/镜头/节点编号、裸 UUID、分类标记）。
 * 返回命中的首个完整编号，无命中返回 null；排除创作者日期标签（如 shot-20261229）及带扩展名文件名（如 shot-20261229.mov）。
 */
export function findInternalId(text: string): string | null {
  const value = String(text ?? '')
  for (const pattern of INTERNAL_ID_PATTERNS) {
    const match = pattern.exec(value)
    if (match) return match[0]
  }
  return null
}
