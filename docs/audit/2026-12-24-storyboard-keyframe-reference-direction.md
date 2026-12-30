# 首帧参考图：方向检查

**全图**：docs/engineering/seams.json 的分镜行/画布参数交接；docs/engineering/concept-owners/storyboard.shot-outbound.json。

## 0. 一句话根因

首帧图属于一镜的图片生产步骤，但方案类型、出站编译、创建与投影、自动引用、行内交互曾只给视频本体完整的参考图生命周期。

## 1. 归类

| 现场 | 直接原因 | 类 |
| --- | --- | --- |
| 09-30 巨龙变人物 | 编译曾加入行上看不见的锚 | 可见内容与出站内容分叉 |
| 首帧绑定角色图仍发零张 | 首帧缺绑定类型，编译固定返回空，投影跳过首帧 | 同上 |
| 旧草稿出图前不能看到默认参考 | 自动引用只认视频本体及其模式 | 同上 |

## 2. 为什么会复发

同一行包含两个不同模型的生产步骤，只有视频步骤有完整参考绑定。铁律 ⑩ 说的=摆的、⑫ 点了=以为的要求每个步骤有自身可见的提示词和引用。最早可拦住的是设计及共享编译边界，09-30 的对等测试只比本体，没有首帧有图/无图两种形状。此轮把这两种形状加入同一对等测试。

## 3. 预测与复查

| 预测 | 量具 |
| --- | --- |
| 空编译回归或全部阻挡时，六入口对拍至少一条失败 | shotOutbound.parity.test.ts，有图与零图两组；旧实现已红 |
| 已生成的首帧会被自动引用修改 | storyboardAutoReference.test.ts 旧数据与有结果反例 |
| 图像参考超上限或模式不收图会静默丢失 | shotOutbound.parity.test.ts 超限与不支持输入反例 |

2027-01-24 复查此合同和对等测试；任一预测落空则重开。

## 4. 靶子独立性

用户任务书规定有绑定必须发、无绑定正常跑、旧图保留。实现线在修改编译前跑了有图反例，收到空桶。设计样张的真实窗口 zh/en 对照以及真实服务商出图仍待协调验收。

## 5. 归属

这一整块：分镜行各生产步骤的可见出站内容。

归谁：electron/shared/storyboard/storyboardPromptCompiler.ts 的 compileShotOutbound（storyboard.shot-outbound）；槽与模型按现有档案和 shotReferenceMetaPatch 投影。

我们哪里绕开了它：旧 compiler 首帧分支固定空引用，buildShotRowNodes 与 projectShotNode 未用同一份首帧绑定，行只挂本体 ShotReferenceStrip。

成熟实现对照：L1 仓库现用 Zod 3.25.76（electron/shared/storyboard/storyboardPlanSchema.ts；[Zod 源码](https://github.com/colinhacks/zod/tree/v3.25.76)）允许在同一解析合同中表示嵌套可选字段。L2 现用画布参考槽与请求编译（referenceList.ts、catalogTaskActions.ts）已经解决按模型声明摆放素材，按相同入口传参。L3 React 19.3.1 外部 store 订阅模式（PromptEditor / useNomiRichTextEditor， [React 源码](https://github.com/facebook/react/blob/main/packages/react/src/ReactHooks.js)）使提示词与绑定保持同一个 plan 主人。分镜的首帧依赖和出站意图属于 Nomi 领域，继续复用这些现有组件与机制。

## 6. 方案比较

| 选项 | 代价 | 复发风险 | 推荐 |
| --- | --- | --- | --- |
| 五处各自补字段 | 五处维护同一引用规则 | 新入口与报价仍可掉图 | |
| 首帧与本体共用编译、引用槽投影、自动引用和参考条 | 补齐可选字段与两组对等测试 | 新入口默认经过同一构造器 | 是 |
| 删除首帧图步骤 | 创作者失去先确认画面再出视频的工作流 | 不再提供用户所需能力 | |

## 7. 用户权衡

首帧可自行带图保持角色一致性，用户能够在发送前编辑与检查图像引用，已生成首帧保留原结果。

## 特征测试

- src/workbench/creation/storyboard/exec/shotOutbound.parity.test.ts
- src/workbench/creation/storyboard/exec/storyboardAutoReference.test.ts
- src/workbench/creation/storyboard/shotRow/StoryboardShotRow.structure.test.ts
