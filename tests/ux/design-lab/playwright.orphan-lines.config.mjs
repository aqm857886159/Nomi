// 设计实验室「短末行」检查的 Playwright 配置：与视觉基线同一套服务器与取景，只换测试文件。
// 不并进视觉配置的原因见 design-lab.orphan-lines.spec.mjs 头注。
import base from './playwright.config.mjs'

export default { ...base, testMatch: /.*\.orphan-lines\.spec\.mjs$/, reporter: [['list']] }
