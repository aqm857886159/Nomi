// 「这条走查没跑」的退出码，唯一出处（纯常量、零依赖）。
// 单独成文件是因为夜跑汇总（scripts/nightly-walk-summary.mjs）在 pnpm install 之前就要读它，而 _launchApp.mjs 一加载就拉 playwright。
// 谁判红 / 绿 / 跳过：只有 scripts/nightly-walk-summary.mjs 的 walkVerdict；工作流 bash 不再自己比对数字。
export const WALK_SKIPPED_EXIT_CODE = 125
