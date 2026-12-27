# 方向检查：剪辑页「哪一栏开着、多宽、谁让谁」反复出问题（类根因复盘，RW）

- 日期：2026-12-27
- 触发：`src/workbench/preview/` 14 天 27 个 fix；`PreviewWorkspace.tsx` 60 天 11 个；自写登记 `preview-editor-panels` 30 天 8 个。这次又要动它们。
- 写的人：实现线。摆位已经在设计图里定好（`docs/design/boards/2026-12-27-editing-layout`），这份只答「这一块归谁、我们哪里绕开了它」。

**这一处的全图在哪**：表外。舞台多宽从 `PreviewWorkspace.tsx` 量出来，进 `panelLayout.ts` 算成每一栏的宽，再交给 `react-resizable-panels` 画。右边对话那一栏不走这条路：它的开合在 `agentFormStore.ts`，宽在网格轨道里，位置由 `ShellAgentHost.tsx` 挪。

### 0. 一句话根因

右边同时有「属性」和「和 Nomi 的对话」两栏，开合记在四处，多宽记在三处，放不下时先收谁又记一处。人一次只看其中一栏，我们却要替他管两栏怎么抢地方。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 1280 宽开着 Nomi，左栏被压成 32 像素、字竖着排（11-04） | 三栏最小宽加起来比舞台还宽 | 两栏抢一块地 |
| ⌘Z 重开的属性栏还是收起条（11-05） | 「先收谁」记在另一处，撤销漏改 | 两栏抢一块地 |
| 关掉 Nomi，属性栏被撑到 420 还存进了项目（11-04） | 机器算出来的宽当成人拖的写回 | 同一件事好几个写的人 |
| 只打开不改，项目文件变了（11-13） | Nomi 栏开没开同时写在项目里和本机 | 同一件事好几个写的人 |
| 从布局菜单关掉 Nomi，本机那份没跟着变（这次读代码看到） | `editingPanelLayoutSlice.ts` 的 `commitLayout` 直接改显示态，没经过 `agentFormStore.ts` | 同一件事好几个写的人 |
| 点「竖屏预览」，另外三页的 Nomi 也变窄（这次读代码看到） | 四页共用一个宽，剪辑页的预设会改它 | 同一件事好几个写的人 |

### 2. 为什么这一类会一直出现

每次修的都是「两栏同时开着时怎么分」，没有问过「要不要同时开着」。人在调一镜的时候看属性，不调的时候看对话，两栏一起开只是让片子更窄。只要还是两栏，就一定有「先收谁」，也就一定要有人记它。

三条体验铁律：⑫ 点了=以为的。点一下收起条就该看到它展开，这条在窄窗里破过两次。⑩ ⑪ 不适用。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 从布局菜单收起 Nomi，重开软件它又出来了 | 主干上：菜单里关掉 Nomi，读本机那份 `nomi:shell-agent-form:v1`，`preview.collapsed` 还是 `false` |
| 再加一个改布局的入口，又会漏记「先收谁」 | 新入口只写 `editingPanelLayout`，1280 宽点开的那栏仍是收起条 |
| 字幕多了样子、颜色以后，属性栏 200 宽放不下 | 英文、200 宽看 `TextClipFields.tsx` 那一组 |

### 4. 靶子独立性检查

- 宽和位置的对错来自设计图和它的对照表，不是写代码的人定的；五档宽的数先写进板，再写进测试。
- 「选中就是属性、不选就是对话、话不丢」这条测试先在旧的两栏上跑，必须红。
- 原来钉着「Nomi 整列到底」「先收属性」的走查作废，逐条写清新的对错再改，不为变绿改数。

### 5. 这一整块归谁（P0）

这一整块：剪辑页几块卡各占多宽、放不下谁让、右边那张卡此刻出什么。
归谁：拖动和约束归 `react-resizable-panels` 4.27.5（https://github.com/bvaughn/react-resizable-panels）；多宽和谁让归 `src/workbench/preview/panelLayout.ts:102` 的 `resolveEditingStageFrame`；右边开没开归 `src/ui/app-shell/shell/agentFormStore.ts:160` 的 `shownForm`（跟机器走，11-13 定的）。
我们哪里绕开了它：`src/workbench/preview/PreviewWorkspace.tsx:271` 把对话那一栏放在面板组外面的网格里，`resolveEditingStageFrame` 算宽时不知道有它；`src/workbench/preview/editingPanelLayoutSlice.ts:177` 的 `commitLayout` 自己写「Nomi 栏开没开」，没经过 `agentFormStore.ts`；`src/workbench/preview/editingPanelLayoutSlice.ts:62` 另存一份「放不下时留哪一栏」；`src/ui/app-shell/shell/agentFormViewStore.ts:18` 用窗口宽 1060 判断剪辑页放不放得下，和舞台真实的宽对不上。

**成熟实现对照（必填）**

- L1 `react-resizable-panels`：拖动、最小最大宽、收成条都是它的，我们只把算好的宽整组交给它（`setLayout`）。继续用，不加包装。
- L2 OpenCut（MIT）：右边只有一块属性，出什么只看选中了什么，没有选中就是一句话（https://github.com/OpenCut-app/OpenCut/blob/8d5d95ea60e040d7579a77031026fd60b9e0098f/apps/web/src/components/editor/panels/properties/index.tsx）；几栏的宽存在本机，不进项目（https://github.com/OpenCut-app/OpenCut/blob/8d5d95ea60e040d7579a77031026fd60b9e0098f/apps/web/src/stores/panel-store.ts）。我们照它的「一块卡、看选中」，没选中时出对话，比一句空话有用。
- L3 `react-reverse-portal`：同一棵界面挪位置、不重挂，对话切来切去草稿和滚动都在。外壳已经在用，这次继续用它。

自写登记 `preview-editor-panels`：为什么现在不换，因为 OpenCut 的面板和它自己的编辑器状态绑在一起，拿不出来单用；拖动和约束已经是现成库。哪天换：2027-01-19 前按登记复查一次。

自写登记 `preview-media-stage`：这次只碰其中一小块，播放那排放哪（`src/workbench/preview/PreviewControlBar.tsx`）。原来那排盖在画面上、高写死成几个数，按钮一多就压住画面。现在它是画面下面的一排，照剪映；多高交给浏览器自己的布局，放不下收哪颗交给设计系统现成的 `NomiOverflowRow`。画面还是「按比例放进剩下的地方」这一个判断。整块为什么现在不换：换渲染器要先对出它和导出的每一帧一样，这次没有动出图的路。哪天换：2027-01-19 前按登记里写的几样对照。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 两栏都留，补上菜单、预设漏写的那几处 | 小 | 会。下一个改布局的入口又漏 | 1280 宽片子仍只剩 480 | |
| 换一种做法 | 右边并成一张卡：选中出属性，不选出对话；四块卡都进同一个 `resolveEditingStageFrame`；开合只听 `agentFormStore.ts` | 动约 30 个文件和 9 份走查，这次做完 | 「先收谁」没有了，因为只剩一张卡能收；开合只剩一个写的人 | 升级后第一次打开，以前收起 Nomi 的人会看到右卡开着，收一下就记住 | 推荐 |
| 删掉 | 只删属性栏，改数字都靠和 Nomi 说 | 最小 | 不会 | 调一下音量也要说一句话，慢 | |

### 7. 用户要权衡的核心

右边少一栏，片子大一圈；代价是边看对话边改属性做不到了，要点一下来回换，话和滚到哪都留着。

## 特征测试清单（动结构前先锁住）

- `src/workbench/preview/panelLayout.test.ts`：五档宽各是多少。
- `tests/ux/window-narrow-pages.walk.mjs`、`tests/ux/editing-panel-system.walk.mjs`：真窗口里量四块卡。
- 选中、改音量、点「×」、说一句、再选：同一个对话节点，草稿和滚动都在（先在旧的两栏上跑红）。
