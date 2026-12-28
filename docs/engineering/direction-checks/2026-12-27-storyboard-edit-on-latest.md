# 方向检查：分镜表连着改两下，第二下把第一下冲掉

日期：2026-12-27。分支：`fix/storyboard-edit-on-latest`。

**这一处的全图在哪**：`docs/engineering/seams.json` 的 `draft-save` 画的是内容进 store 以后怎么存盘，这次坏在它前一段（界面、助手把改动交给 store），表外。那一段的全部写口列在第 5 节。

### 0. 一句话根因

改方案的口子收的是「改好的一整份」。整份从哪来由调用的人自己拿，画面上那份要等下一次渲染才新，一个动作里连着改两下，第二下就拿旧的整份盖回去。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 这次（走查 `storyboard-table-phasec` 连红两次） | @ 选图先往参考那一排加图、再改提示词，两下都拿渲染时的方案算整份 | 拿旧的整份盖回去 |
| 这次顺带查出：参考那一排「切方式再放图」分两次写 | 同上，第二次把刚切的方式冲掉 | 拿旧的整份盖回去 |
| 这次顺带查出：从别的镜头粘贴带图的字、删掉一枚图再撤销，字里有图、参考那一排没有 | 只有 @ 选图那一处往参考里加，别的来路只改了字 | 字和参考各写各的 |
| 同一天补上：文生图的镜头里 @ 或粘贴一张图，图被去掉、也不说为什么；点「+」会换成「改图」 | 「要不要换方式、放不下是因为什么」只写在「+」那一处 | 字和参考各写各的 |
| 这次顺带查出：助手改多镜先等画布目录、再写整份 | 等的那段时间里创作者改的字被盖掉 | 拿旧的整份盖回去 |
| `a3e235a203`（12-24） | 撤销落到了别的文稿上 | 写的时候没钉目标，和这次相邻：都是「写到哪一份」由调用的人临时决定 |
| `721760219b`、`40cfee11e0`（12-20） | 菜单点击顺带选了行；选中后底栏没收 | 界面点击，和这次不是一类，只是在同一个文件 |

### 2. 为什么这一类会一直出现

`onChange(某函数(plan, …))` 每一处单看都对，类型也对，只有一个动作里写两次才坏，读代码看不出来。以后任何人往这张表加一个「顺手再改一处」的动作，都会再坏一次。

「字和参考各写各的」那一类：往字里放一枚图的来路不止 @ 一条，每条都要记得再去写参考，漏一条就对不上。改成只看字从旧变到新多了哪枚、少了哪枚（`shotReferencePlacement.ts` 的 `followMentions`），来路不用管。放哪一格、要不要换方式、放不下是因为什么，和「+」问同一个 `placeReference`；放不下就在参考那一排底下说一句现成的话。放不下的图由编辑器在同一个撤销步里从字里去掉，所以不需要再有一句「有几张图不在参考里」。

三条体验铁律：⑩ 说的=摆的，相关：字里有这张图，参考里就该有。⑫ 点了=以为的，相关：他按生成时以为三张都发出去。⑪ 能选到，不适用。

### 3. 什么会证明这次判断错了

| 出现什么就算判断错了 | 谁来发现 |
|---|---|
| 连着改两下仍丢一下 | `src/workbench/creation/storyboard/storyboardEditsKeepLatest.browser.test.ts` |
| 助手写回时冲掉创作者刚改的 | `src/workbench/generationCanvas/agent/storyboardWriteOwnership.test.ts` |
| 字里有图、参考那一排没有（粘贴、撤销、以后的新来路） | 同一份浏览器测试的第二段，和走查 `storyboard-table-phasec` 第 8 步 |
| 又有人把整份盖回去 | `scripts/check-storyboard-owner.mjs` 第五段，按文件点名 |

### 4. 靶子独立性检查

- 坏结果由走查先发现（不是这条线写的断言）；新测试在主干源码上先跑红，再看修完变绿。
- 走查这次改严：原来只看字里有没有图，现在看参考那一排、重开以后、供应商收到的请求。

### 5. 这一整块归谁（P0）

这一整块：改一份已有的分镜方案（界面、助手、批量执行写回）
归谁：我们唯一的主人 `src/workbench/workbenchDocumentSlice.ts` 的 `editStoryboardPlan`；做法是 zustand 官方的「更新函数」：https://github.com/pmndrs/zustand#read-from-state-in-actions 的 `set(state => result)`，React 也这样要求连着更新：https://react.dev/learn/queueing-a-series-of-state-updates
我们哪里绕开了它：`StoryboardShotTable.tsx` 的 `onUpdate`、`onInsertBelow`、`onCopy`、`onMoveToScene`、`onKeyboardMove`、`onDrop` 和采用版本；`StoryboardPlanEditor.tsx` 的标题、参考卡、加镜、删镜、撤销删除、自动引用；`StoryboardFilmAspect.tsx`；`StoryboardPlanStrategyPanel.tsx`；`exec/storyboardOverrideActions.ts`；`exec/storyboardActionGuard.ts`；`src/workbench/capability/storyboardPresent.ts`；`agentStoryboardDesign.ts`；`applyCanvasToolCall.ts` 的 `patch_shots`。这次全部改过来

**成熟实现对照（必填）**：React 的 `setState(prev => next)` 解决的就是同一件事，只是它不禁止另一种写法；ProseMirror 的 `state.tr` 从当前状态起步，过期的 transaction 直接报错（https://github.com/ProseMirror/prosemirror-state/blob/master/src/state.ts 的 `applyInner`：「Applying a mismatched transaction」）。我们接 zustand 的更新函数，再学 ProseMirror 让旧的那份递不进来，用类型挡。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | @ 选图那一处把两次写合成一次 | 最小 | 会。切方式再放图、助手等目录、以后每个新动作都会再来一次 | 看着修好了 | 否 |
| 换一种做法 | 写口只收「怎么改」：最新那份进、改好的出；最新那份带类型记号，只有 `applyPlanEdit` 交得出来 | 分镜表这一支的写口全改 | 不会。拿旧的整份写不出来，类型检查就红；「作者交来一整份」单独一个口，门岗按文件点名 | 改的地方多，靠类型检查兜住 | **是** |
| 删掉 | 去掉分镜表里的 @ | 用户天天用 | 其余几处照样坏 | 退步 | 否 |

**这次为什么不是再加一层**：`applyShotRowPatch` 和它的测试、行上自己合并补丁的那段、按位置改提示词的旧函数同一个改动里删掉；没有保留收整份的旧写法。
