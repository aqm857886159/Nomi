# 库筛选恢复与名称可读性 · #345

全图在交接处表外。搜索和分类状态由各面板持有，经过分组或流程查询后交给 DesignEmptyState。文稿名称取自当前文稿。

### 0. 一句话根因

面板只根据可见条数给出提示，漏掉了产生空结果的筛选条件和恢复动作。

### 1. 归类

| 现场 | 直接原因 | 类 |
|---|---|---|
| 三库搜索无结果 | 原生清除键隐藏，空态只给文字 | 缺恢复操作 |
| 我的图片提示词切到视频 | 按类型判断库存 | 混淆库存与结果 |
| 文稿和流程来源被截断 | 完整名称只在文本中 | 缺悬浮标题 |

### 2. 复发条件

⑫ 点了就应恢复可见结果。原有 library-layout.walk.mjs 只检查无结果文案，无法发现缺少操作。⑩ 和 ⑪ 的模型参数不涉及此处。

### 3. 预测与复查

2027-01-09 复查。若只清查询，空收藏仍看不到未收藏的流程。若继续按类型判断库存，只存图片时切到视频仍会被引导新建。下列测试任一失败即重开。

### 4. 靶子独立性

一步重置由任务指定，测试与实现同线。未发现既有验收要求保留筛选，保留原有换词提示。

### 5. 归属

这一整块：库筛选后的恢复操作。
归谁：src/workbench/library/LibraryDiscoveryToolbar.tsx:6 统一执行，三个面板提供各自的默认值。
我们哪里绕开了它：原 PromptLibraryPanel.tsx:246、SkillLibraryPanel.tsx:275、WorkflowLibraryContent.tsx:312 各自只传空态文字。

L1 原生表单重置无法单独还原 React 分类状态。L2 [Algolia 的清除组件](https://github.com/algolia/instantsearch/blob/master/packages/react-instantsearch/src/widgets/ClearRefinements.tsx)把恢复逻辑交给统一操作。L3 仓内 ProjectLibraryPage.tsx:548 已有清搜索入口，三个库还要还原分类或收藏。复用 DesignEmptyState.action 与 WorkbenchButton，保留各库的领域筛选。

### 6. 三条路

| 做法 | 代价与风险 |
|---|---|
| 各库单独清搜索 | 分类仍可挡住结果 |
| 推荐共用恢复按钮 | 面板要给出筛选初值，新增筛选时需覆盖对应测试 |
| 删除类型过滤 | 老用户失去按图片或视频查找的能力 |

### 7. 用户取舍

按钮写明搜索和筛选都会清除，用户也可以保留分类手动换词。库存与历史不变。

### 特征测试

src/workbench/library/LibraryDrawers.test.tsx 覆盖三个库重置、类型错配和两个完整标题。改前独立 jsdom 检查已复现三个缺失按钮与文稿标题缺失。
