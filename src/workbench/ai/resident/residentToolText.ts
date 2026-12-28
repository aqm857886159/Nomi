import { redactKernel } from '../../../../electron/shared/redaction/redactKernel'

// Display-only redaction. No transcript cache or browser storage.
export function redactResidentSensitiveText(value: string): string {
  return maskResidentSensitiveText(value).slice(0, 2_000)
}

/** 只遮不截：给整段都要看得到的地方用（整理出来的要点）。 */
export function maskResidentSensitiveText(value: string): string {
  return redactKernel(value, { urls: 'local', mask: '[redacted]' }).trim()
}

/**
 * 用户看得见的地方（Agent 面板的失败行、工具卡展开体）**不许出现**的两类东西：
 *   · 服务商 / 工具的原始 JSON（`{"error":{"code":…}}`、整段入参 / 回包）；
 *   · 内部标识：供应商路由键（`apimart/…`）、候选 / 操作 / 生成事务 id、`[nomi-classified: …]` 分类标记。
 * 判据是**形状**不是词：一句人话里不会出现 `"code":`，也不会出现 `op-<uuid>`。
 * 走查监视器（`tests/ux/full-walk/outcomeText.mjs`）用同一组形状在真实界面上验收。
 */
const INTERNAL_SHAPES: readonly RegExp[] = [
  /[{[]\s*"[\w$-]+"\s*:/,
  /"(?:message|code|type|param)"\s*:\s*(?:"|\d|null)/,
  /invalid_request_error|insufficient_quota|rate_limit_exceeded|authentication_error/,
  /\b(?:apimart|kie)\/[a-z0-9][\w.-]*/i,
  /\bcand-op-[\w-]+/,
  /\bgen-v2-[\w-]+/,
  /\bop-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i,
  /\[nomi-classified:/,
]

/** @internal 只给测试用 */
export function leaksInternals(text: string): boolean {
  return INTERNAL_SHAPES.some((shape) => shape.test(text))
}
