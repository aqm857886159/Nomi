# 短版设计卡｜桌面项目只走主进程，退役 localStorage 回落

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

H2 #3 · 按 [Mac1 裁决 #7881809564](https://github.com/aqm857886159/Nomi/pull/2133#issuecomment-7881809564) 重写，待协调复核。未标版本的行号以 `62f044299` 为准。

## ★1 老用户升级后照常打开原项目

从 v0.1.3 起，打包版默认以 `file://` 加载，通过 preload 提供项目桥（`v0.1.3:electron/main.ts:84-87`、`v0.1.3:electron/main.ts:124`、`v0.1.3:electron/preload.ts:13-20`）。`v0.1.3:src/workbench/project/projectRepository.ts:47-64` 已在加载时清理旧备份，`v0.1.3:src/workbench/project/projectRepository.ts:323-343` 的备份索引只留 1 个修订，列表优先走桥。按裁决与[发布记录](https://github.com/aqm857886159/Nomi/releases)，未对外发布无桥网页版。已有桌面项目留在原工作区，无需迁移。

## ★2–3 构建期固定宿主，同一提交删回落

- 桌面构建只注入主进程项目桥，读写归 `electron/projects/repository.ts`。移除 `src/workbench/project/projectRepository.ts:16-32`、`src/workbench/project/projectRepository.ts:47-49` 的旧依赖和重导出，删无桥写入（如同文件 205–211、359–378）。在 `.dependency-cruiser.mjs` 的 `forbidden` 数组加入禁入规则，由 `check:boundaries` 强制执行。桌面入口经任何静态或动态依赖都不能到达 `src/workbench/project/projectStorage.ts` 或 `src/workbench/project/projectBackup.ts`。用打包模块图复核。
- 同删 `deleteLocalProject` 末尾清正文、备份及重写索引的代码（`src/workbench/project/projectRepository.ts:416-437`），保留桥删除结果和素材缓存失效。依赖无桥分支的测试改用假桥，复用 `src/workbench/project/projectRepository.workspace.test.ts:17-32` 的 `stubBridge`，将同文件 49–61 行的无桥成功用例改为假桥创建，另测缺桥启动失败。

## ★4 启动先验桥，再做一次只读探测

缺桥立即明确报启动错误，在加载工作台和任何持久化副作用之前停止，绝不回落到 localStorage。有桥时仅在首次启动对当前 `file://` 来源做一次只读探测。把 `src/workbench/project/projectStorage.ts:1-5` 的四个键名常量提到无副作用模块，探测器不能导入同文件 7–18 行的清理逻辑。

- 精确匹配索引 `tapcanvas-open-workbench-project-index-v1`，按前缀匹配 `tapcanvas-open-workbench-project-v1:`、`tapcanvas-open-workbench-project-backup-v1:`、`tapcanvas-open-workbench-project-backup-index-v1:`。
- 无命中则不做任何操作。有命中就将原文导出成文件，不解析、不改写，并提示用户走普通导入。原键不改不删，不自动入库，重开不重复导出。探测或导出失败明确报错，保留原件。

## ★9 独立验收｜三项全部用真打包版

| 场景 | 必须同时满足 |
|---|---|
| 用 v0.24.1 安装包建项目，在同一资料目录升级 | 项目数和逐项目内容摘要完全相等，升级前后 localStorage 项目键数均为 0 |
| 首启前在 `file://` 来源人工放入一条真实项目记录 | 恰好 1 个导出文件，原文一致，提示普通导入，原键和值逐字不变 |
| 拔掉 preload 后启动 | 明确报启动错误，localStorage 零写入 |

实施 PR 由非实现线按四类独立验收，附升级前后摘要、导出原文比对和缺桥写入记录。回退保留工作区与导出文件，不清原键。
