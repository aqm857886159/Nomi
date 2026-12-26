# 方向检查：助手定的风格发不到出片模型（协作仓 #459）

**这一处的全图在哪**：`docs/engineering/concept-owners/storyboard.shot-outbound.json`（一镜发出去什么），根因合同 `docs/fixes/2026-09-30-storyboard-outbound-owner.root-cause.json`。

### 0. 一句话根因

9 月 30 日把「偷偷追加」删了，一镜从此只发自己的字和连上的图；教人写字的那几处（助手工具、规划器、技能、新建菜单）没跟着改，还留着一种「只有字、不生成图」的卡，写进去的字哪里都到不了。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 「全片暖色胶片感」三镜都没收到 | 工具收 `carrier: text`、`kind: style`，技能说「自动拼进每镜」 | 规则改了，写入口还能造出没有作用的东西 |
| `workbench-generation` 教写 `kind: "video"` | 工具参数早改叫 `media`，技能没人核 | 技能正文里的参数没有对照工具表 |
| 回执只说「这张卡连不上」 | 没有说下一步该把字写到哪 | 拒收不带下一步 |

### 2. 为什么这一类会一直出现

发送端只有一个主人，写入端有五处：建卡和改卡两个动词、对外接口、规划器、新建菜单。有的自己列一份「卡有哪几种」，有的直接拿存盘格式当能写的格式。发送端改规则时，编译器看不见另外这五处。技能正文是散文，门岗只核字段名在不在，不核取值。

#### 三条体验铁律

| 铁律 | 这一处的回答 | 证据 |
|---|---|---|
| ⑩ 说的=摆的 | 助手说「全片暖色胶片感」，三镜的提示词里都有同一句 | 真模型题库 `evals/datasets/skill-real-run-bank.json` D07，判据 `style-in-every-shot` |
| ⑪ 能选到 | 五处写入口的「卡有哪几种」来自同一份 `authoredPlanAnchorSchema` | `electron/agentLane/agentSameKernelPokaYoke.test.ts` |
| ⑫ 点了=以为的 | 菜单里不再有选了没作用的「风格」「仅提示词」 | 设计实验室 `sb-zone-14-legacy-text-cards` |

### 3. 什么会证明这次判断错了

| 出现什么就算判断错了 | 谁来发现 |
|---|---|
| 真模型还是有一镜漏写风格 | 题库 D07；三次里两次漏，就说明光靠说明不够，提前做协作仓 #440 的「写一句、选中几镜都写上」 |
| 有人又给写入口加回一种发不出去的卡 | `agentSameKernelPokaYoke.test.ts` 的三种卡断言 |
| 技能又教一个不存在的参数或取值 | `check:skill-tool-binding` 的「参数名: 取值」一条 |

### 4. 靶子独立性检查

- 题库判据只看提示词原文有没有同一句，不看工具名，不是照着修法写的。
- 门岗的反例是主干上真有的旧技能：放回去报 14 处，逐条看过都是真错；改后 148 份全绿。
- 以前量过「文字锚不占图槽」的用例改成「文字锚造不出来」，旧项目读得开另有用例守着。

### 5. 这一整块归谁（P0）

这一整块：一镜发给模型的字和图，由谁写、写在哪。
归谁：发送归 `electron/shared/storyboard/storyboardPromptCompiler.ts` 的 `compileShotOutbound`；能写哪几种卡归 `electron/shared/storyboard/storyboardPlanSchema.ts:113` 的 `authoredPlanAnchorSchema`。
我们哪里绕开了它：主干上 `electron/shared/agentCapabilities/verbs/writeVerbs.ts:53,188` 和 `electron/shared/agentCapabilities/canvasModelShapes.ts:41` 自己列种类，`src/workbench/generationCanvas/agent/runStoryboardPlanner.ts` 拿存盘格式当模型能写的格式，`src/workbench/creation/storyboard/anchorZone/StoryboardAnchorRow.tsx` 另开「仅提示词」，都比发送端多。

**成熟实现对照（必填）**：

- InvokeAI（Apache-2.0）[`promptTemplates.ts`](https://github.com/invoke-ai/InvokeAI/blob/d709ad6ba65c84221cdb57edfa60a75e7a6cf896/invokeai/frontend/web/src/features/generation/core/promptTemplates.ts)：风格模板可以套，但提交和「看合并后的提示词」读同一个函数，还有一颗「合进提示词」，把模板的字写进框里让人改。我们取它的结论：风格词最后要落在看得见、能改的提示词里。「写一次、每一镜都写上」放进协作仓 #440，不在后台拼。
- OpenAI 的[函数定义建议](https://developers.openai.com/api/docs/guides/function-calling)：用枚举和对象结构让无效的写法写不出来。照它把两种没作用的卡从字段里删掉，不靠说明劝。
- 自写理由：分镜的「卡」和「一镜发什么」是我们的领域形状，没有现成库可接。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 只改三份技能的说法，工具留着文字卡 | 最小 | 会：工具还收，换个模型、换份技能照样写进去 | 助手继续被骗 | |
| 换一种做法 | 五处写入口共用一份「能新建哪几种卡」，只剩会出图的三种；风格写进每一镜；门岗核技能里的取值 | 模型看到的字段变了，要重出基线；创作者新建时少两个没作用的选项 | 新建这条路上造不出来；技能写错取值推送前就红 | 旧卡要照样读得开 | 推荐 |
| 删掉 | 连存盘里的旧文字卡一起删 | 要改存盘格式和迁移 | 不会 | 老项目里创作者写的字会没 | |

恢复后台追加也不选：那是 9 月 30 日「写巨龙出人物」的原因。

### 7. 用户要权衡的核心

新建时少两个选项，它们从 9 月 30 日起就没有作用，创作者没少任何能用的东西；换来的是风格真的进到每一镜。

## 特征测试清单（动结构前先锁住）

- `src/workbench/creation/storyboard/exec/shotOutbound.parity.test.ts`：六个入口逐字节发一样的东西，没有改。
- `electron/agentLane/agentSameKernelPokaYoke.test.ts`：旧文字卡读得开、改得了名。
- `src/workbench/generationCanvas/agent/storyboardPlanEdits.test.ts`：旧文字卡改成角色 / 场景 / 道具后会出图。
