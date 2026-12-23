// 设计实验室「短末行」检查的 Playwright 配置：与视觉基线同一套服务器与取景，只换测试文件。
// 不并进视觉配置的原因见 design-lab.orphan-lines.spec.mjs 头注。
//
// fullyParallel: true 只为让 Playwright 原生 `--shard=i/n` 按「单格」切（这一份 spec 是单文件，false 时按文件切，
// 一片拿全部、其余为空，实测 941 / 0 / 0）。workers 仍是 1：同机多 worker 在 CI 那台 3 核机上更慢还有假红
// （2026-11-14 实测，见 quality-gate.yml），WebGL 导演台格也靠这个稳。CI 在 Linux 上按格分片跑，片数见 labBudget.mjs。
import base from './playwright.config.mjs'

export default {
  ...base,
  webServer: { ...base.webServer, env: { NOMI_ORPHAN_PREVIEW: '1' } },
  testMatch: /.*\.orphan-lines\.spec\.mjs$/,
  reporter: [['list']],
  fullyParallel: true,
  workers: 1,
}
