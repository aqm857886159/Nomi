# 只对照这次改动可能影响的界面

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

## 先从改坏一次开始

旧图可能比主干落后几个月。一个弹窗两版都完整显示，固定图片却会提示变化。另一头，未拍板的屏整屏跳过，浅色背景换色也可能被容差吞掉。这样很难回答一次提交究竟改了哪些画面。

在同一台机器用同一版 Chromium 和字体，分别打开共同祖先与待审提交的实验室。只列出真正变动的格子。试行期照旧运行 Mac、保留旧图和现有拍板步骤。先以五个实际 PR 并行核对，再由负责人决定迁移。

## 现有能力与取舍

- [TurboSnap](https://www.chromatic.com/docs/turbosnap/) 从组件的依赖追到受影响的故事。[Vite 插件](https://vite.dev/guide/api-plugin) 能在打包时调用 [Rollup 模块图](https://rollupjs.org/plugin-development/#this-getmoduleinfo)。沿用实验室入口、别名和插件，追踪静态与动态导入，不解析 import 文本。每份登记文件是最小安全边界，里面的状态一起选。
- [reg-suit 的 Git 键](https://github.com/reg-viz/reg-suit/tree/master/packages/reg-keygen-git-hash-plugin) 提供按提交查找基准的用法。已有 localRelative 负责取 Git 共同祖先、隔离源码、相同依赖时复用安装和验浏览器，继续用它。
- [Playwright 的截图断言](https://playwright.dev/docs/test-snapshots) 负责等画面稳定、断言、生成差异和三图。沿用已有的页面准备信号和真实渲染，按屏列出每一格。参考 [Argos](https://argos-ci.com/diff) 和 [BackstopJS](https://github.com/garris/BackstopJS) 的并排审阅。图留在本次运行的产物内。
- 初次在 Windows 实际打包看到 5,358 个模块、86 份登记源码、39 屏、983 格。预览视频舞台涉及 4 格，工作台状态涉及 858 格。依赖闭包是可能受影响的范围，最终屏差异以两端实拍为准。

## 边界和回退

收两端依赖的并集，同时保留新增和删除，登记、截图或报告残缺时不给无变化结论。字体、公共样式和颜色令牌走全部。小范围用一台机器，超过单机工作量的改动分四片。超过 60 格变化时按屏出主干在左、候选在右的总览，并能打开该屏逐格看。审核针对本次两端及屏的内容，改动作者不能签自己的图。

在对话面板、分镜表、底栏、设置各改一处，确认画面真的被识别。另看同一提交、无关路径、增删格和跳过名单、容差被改回的反例。耗时分别列就绪、实际拍摄和排队。试行中出问题可撤回新增的 Linux 工作流及配对入口。保留原 Mac 门岗。
