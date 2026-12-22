# 方向检查：画布控件误用 i18n 命名导入

触发：`src/workbench/generationCanvas/nodes/controls/` 近 14 天已有 2 个 fix，这一刀是第 3 个（`scripts/fix-churn.mjs`）。前两笔是模型身份和画布复制回归，这一笔是生产构建认不出 `import { i18n }`。

**这一处的全图在哪**：表外。发送键禁用文案走 `unmetReferenceDependency`，语言实例的主人是 `src/i18n/index.ts` 的默认导出。

## 0. 一句话根因

语言实例只有默认导出，单测打包不查这道导出，生产 `vite build` 才查，所以错误的命名导入能绿着测试被推上去。

## 1. 归类表：问题 → 直接原因 → 类

| 提交 / 问题 | 直接原因 | 类 |
|---|---|---|
| `0c958f8ef` 节点模型身份 | 预览和请求各认一套身份 | 同一事实两个家 |
| `b88e4c82c` 画布复制与参考模式 | 复制和参考模式各写了一套状态 | 控件状态没有单一主人 |
| 本 PR 的 `import { i18n }` | `src/i18n/index.ts` 只 `export default i18n`，命名导入在 rollup 里不存在 | 单测没走生产构建的导出检查 |

## 2. 为什么这一类会一直出现

控件目录里的修复各自修一个现场，推送前跑的是 vitest。vitest 把这份模块加载进来时没有 rollup 那条「命名导出必须存在」的检查，所以 `referenceDependency.test.ts` 在错误导入下仍然通过。体验铁律 ⑫：用户以为发送键会说出互斥原因，实际整份渲染构建失败，界面出不来。⑩ ⑪ 不覆盖这条构建失败。

这一次改成与 `src/workbench/generationCanvas/nodes/artifact/rasterizeArtifactToReferenceAsset.ts` 相同的默认导入，并让互斥槽测试读到真实文案「改成只用其中一边」。生产构建继续由 `vite build` 拦截下一次命名导入。不另写一条只查字符串的门岗。

## 3. 不改结构的话，接下来会冒出什么（预测，写死）

| 预测 | 怎么验证 |
|---|---|
| 再写 `import { i18n } from '.../i18n'`，单测仍可能绿，`vite build` 红 | `pnpm run build:renderer` |
| 互斥槽同时填上时，发送键文案不再是「改成只用其中一边」 | `pnpm exec vitest run src/workbench/generationCanvas/nodes/controls/referenceDependency.test.ts` |
| 复查日 2026-12-28：控件目录若再出现第 3 个 fix，本页预测未挡住的要升档重开 | `node scripts/fix-churn.mjs src/workbench/generationCanvas/nodes/controls/referenceDependency.ts` |

## 4. 靶子独立性检查

- 文案测试和导入修复是同一条线写的。生产构建是另一条尺子：CI 的 `vite build` 不由这条测试代替。
- 没有「修对了反而掉分」的先例。修对的标准是渲染构建通过，并且互斥文案与 `generationCommon.composer.referencePickOneSide` 一致。
- 靶子没有写错：默认导出本来就是语言实例的唯一出口。

## 5. 这一整块归谁（P0）

这一整块：界面语言实例
归谁：i18next 26.3.6，默认导出在 `src/i18n/index.ts:98`，文档 https://www.i18next.com/
我们哪里绕开了它：`referenceDependency.ts` 曾写成命名导入，绕开了该文件唯一的默认导出

## 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 改成默认导入，补一条读真实文案的测试 | 一行导入 | 命名导入仍要等 vite build 才红 | 推送前不跑构建就会再红一次 CI | 是 |
| 换一种做法 | 给 i18n 再加一个命名导出 | 两个出口 | 还会有人各引各的 | 双轨 | |
| 删掉 | 删掉互斥时的界面句，只留无头文案 | 发送键不再解释为什么不能发 | 构建能过，用户看不到原因 | 坏结果留在界面上 | |

## 7. 用户要权衡的核心

发送键要说出「两边只能留一边」，这句话必须从现成的语言实例读出来，不能为了让单测好写再开一个导出。

## 特征测试清单

- `src/workbench/generationCanvas/nodes/controls/referenceDependency.test.ts`：参考音频和参考图同时填上时，文案是「参考音频或参考图」和「改成只用其中一边」。
