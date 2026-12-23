# 方向检查：容器点击判定被 portal 子孙穿透（RW）

**这一处的全图在哪**：表外。行 / 卡片容器的 onClick、onPointerDown 判「点在我身上」，共五处，现收为 `src/design/ownSurfaceClick.ts` 一个入口。

### 0. 一句话根因

容器靠「排除哪些标签」的名单判断点击落点，而 React 合成事件会沿 React 树穿过 portal 冒泡，菜单选项在 DOM 上不在行里却冒到行，名单永远列不全。

### 1. 归类表

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 12-20 走查：选完模型第 2 行被勾上、浮条盖住下一行 | `StoryboardShotRow` onClick 只放过 button/input/textarea/select，portal 里 `div role=option` 冒泡到行 | 容器点击判定用标签名单 |
| 同形五处（Frame、AnchorRow、TimelinePreview.beginDrag、WorkflowGraphCanvas） | 同样靠 `closest('button')` 之类名单，未认 DOM 包含关系 | 同上 |

### 2. 为什么这一类会一直出现

每个容器各自手写名单，新加一种弹层就多一个漏洞。体验铁律 ⑫（点了=以为的）：点菜单选项预期只改选项，实际还选中了行。

### 3. 预测

| 预测 | 怎么验证 |
|---|---|
| 新容器若不走共用函数，会再被 portal 穿透 | `rg "closest\('button" src/` 新增命中即红灯线索；`src/design/ownSurfaceClick.test.tsx` 钉住 portal 选项不触发 |

### 4. 靶子独立性检查

单测用真实 React createPortal 冒泡，不是 mock 判定函数；「全部拦下」反例：点行空白仍要选中（同测试内）。

### 5. 这一整块归谁（P0）

这一整块：容器对「点击是否落在自己身上」的判定
归谁：我们唯一的主人 src/design/ownSurfaceClick.ts:13；依据 React 官方行为（portal 内事件按 React 树冒泡，react.dev createPortal 文档）
我们哪里绕开了它：改前 src/workbench/creation/storyboard/shotRow/StoryboardShotRow.tsx:526 等五处手写名单，已同 commit 删除

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 行里再加 `[role=option]` 到名单 | 小 | 会，下一种弹层再漏 | 低 | 否 |
| 换一种做法 | DOM 包含关系 + 一个共用函数 | 改五处 | 不会 | 低 | 是 |
| 删掉 | 删行选中 | 丢功能 | - | 高 | 否 |

### 7. 用户要权衡的核心

无，不改样子。

## 特征测试清单

`src/design/ownSurfaceClick.test.tsx`（空白仍选中 / portal 选项不选 / 行内按钮不顺带选）、`StoryboardShotRow.structure.test.ts`。
