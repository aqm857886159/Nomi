# 剪辑浮层、正文字体与文字次动作

交接处表外。设计依据见 `docs/design/nomi-design-system.md` 的阴影与字体表。修前 `fix-churn.mjs` 命中预览、时间轴等目录。预览的既往修复还涉及播放时钟和视频解码，这次只处理样式。

## 0. 根因

组件自行拼样式，绕开了工具类和按钮已经做过的选择。只检查变量存在，无法保证浏览器画出阴影或使用随包字体。

## 1. 归类

| 创作者看到的结果 | 直接原因 | 共同问题 |
| --- | --- | --- |
| 舞台、布局菜单、字幕菜单和转场选择器缺少层次 | Tailwind 3 把任意值分给了阴影颜色 | 重复解释阴影用途 |
| 英文正文回退到系统字体 | 基础字栈与 body 都没选中随包字族 | 重复声明字体 |
| 同类次动作深浅不同 | 五处各写前景和底色 | 重复定义按钮外观 |

## 2. 为什么会漏过

`scripts/check-dangling-tailwind.mjs` 核对命名键。旧写法有合法变量和选择器，仍然缺少 box-shadow。按体验铁律 ⑫ 复核时，除了看见按钮，还要验证点击能打开明细、发出预期事件，键盘能操作流程删除钮。⑩ 和 ⑪ 的模型参数没有变化。

## 3. 预测与复查

到 2027-01-24 重跑 `scripts/tailwindTokens.test.mjs`。任一弹层改回任意值会使扫描失败，直接删类会使对应落点失败，另写 body 字栈也会失败。预期明暗两档对比度都保持在 4.5:1 以上。未达则重开。

## 4. 判据

验收条件来自 #168，测试由实现者编写。改动前 9 项有 7 项失败。另用 Chromium 对照编译产物，四处计算阴影均从 none 变为两层可见阴影。中文浅色与英文暗色都检查了焦点环和动作结果。

## 5. 样式归属

这一整块：剪辑与应用外壳的浮层、正文和次动作样式
归谁：`tailwind.config.ts:194`、`tailwind.config.ts:912` 与 `src/design/actions.tsx:281`
我们哪里绕开了它：原 `TimelineTransitionPicker.tsx:43` 等四处写了歧义类，`tailwind.config.ts:503` 单列字体，`FeedbackButton.tsx:34` 等五处自配外观。

[CSS 自定义属性](https://www.w3.org/TR/css-variables-1/)让正文引用同一字栈。[Tailwind 3.4.19 源码](https://github.com/tailwindlabs/tailwindcss/blob/v3.4.19/src/corePlugins.js#L2400-L2457)把完整阴影与颜色分开注册。[Mantine](https://mantine.dev/core/button/) 和 [Radix Themes](https://www.radix-ui.com/themes/docs/components/button) 都由按钮变体统一外观。Nomi 已有对应的 text 变体。

`timeline-transitions` 决定接缝能否转场，`preview-media-stage` 决定取景，`preview-editor-panels` 决定面板组合。通用样式库无法接管这些领域行为。外观本次即交回现有组件，领域逻辑沿用 `self-written.json` 的 2027-01-19 复核日。

## 6. 取舍

| 做法 | 代价与复发风险 |
| --- | --- |
| 逐处加类型提示和颜色 | 仍要在每个入口维护字栈和交互态 |
| 采用命名阴影、字体变量、text 变体（本次选择） | 次动作跟随统一配色，新增任意值由编译测试拦截 |
| 只删失效类 | 预览仍然没有层次，无法通过落点测试 |

## 7. 创作者的结果

保留全部入口、操作和项目数据。流程删除图标沿用相邻编辑图标的 24px 点击区与角标档。全局 ink-40 不在本次范围内。

特征测试见 `scripts/tailwindTokens.test.mjs`、`scripts/colorMixHue.test.mjs`、`src/workbench/timeline/TimelineSeam.test.tsx` 和 `src/ui/community/FeedbackReportCard.test.tsx`。
