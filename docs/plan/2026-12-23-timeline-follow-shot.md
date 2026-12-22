# 设计卡：镜头挪了、裁了、删了，字幕、图片、配音还在它那一镜上（剪辑主线第 1 步）

- 状态：🚧 已实现，待另一条线验收。
- 接在 `docs/plan/2026-12-22-timeline-single-kernel.md` 后面：那一步把编辑规则收成一处，这一步在那一处里加「别的轨怎么跟」。
- 方向检查：`docs/engineering/direction-checks/2026-12-22-timeline-edit-rules-one-home.md`

```
改动名：别的轨跟着镜头走    线：I-timeline-follow    类别：[其他]（不花钱、不长跑、没有新界面）
```

## 先查别人

1. **Final Cut Pro 的附着片段（做得最好的一家：把「谁跟谁走」做成了时间轴的底层结构，不是一个要记得打开的开关）** · [Connect clips to add cutaway shots, titles, and synchronized sound effects](https://support.apple.com/guide/final-cut-pro/ver7a77ef9e/mac) · 字幕、声音、盖上去的画面附着在主故事线某一帧上，主镜头挪了、删了，它们跟着挪、跟着删；想只动主镜头要按住一个键 · **改了**：跟着走是默认，不是参数，`ripple` 的 `includeText` 因此删掉。
2. **Final Cut Pro 删片段** · [Remove clips from your project](https://support.apple.com/guide/final-cut-pro/remove-clips-from-projects-verc5d34129/mac) · 整段删掉，附着的一起删；换成空隙，附着的留在原处；只删一截，附着的挪到最近的主镜头上 · **确认了**：靠拢删连名下的一起删，留空当删什么都不动，裁掉一截时字幕挪到新开头或新末尾。
3. **OpenCut classic 的 ripple（MIT，已归档）** · [diff.ts](https://github.com/OpenCut-app/OpenCut/blob/cf5e79e919144200294fb9fed22a222592a0aeea/apps/web/src/ripple/diff.ts)、[shift.ts](https://github.com/OpenCut-app/OpenCut/blob/cf5e79e919144200294fb9fed22a222592a0aeea/apps/web/src/ripple/shift.ts) · 比较改前改后，算出每条轨自己空了多少，再各挪各的；删一镜，另一条轨上的字幕不动，而且整件事是个可关的开关 · **改了**：它「比较改前改后」的办法我们没学，因为比较只看得见每条轨自己的变化，看不见「第 1 镜去了哪」；我们让操作自己交出一张「旧时间 → 新时间」的对照，所有轨查同一张。
4. **LTX Desktop（Apache-2.0）** · [useTimelineDrag.ts 第 174–193 行](https://github.com/Lightricks/LTX-Desktop/blob/3755938babe6c98ec6a5d175690f18d691acbe26/frontend/views/editor/useTimelineDrag.ts#L174-L193) · 片段里存着 `linkedClipIds`，拖动时把连着的声音和画面一起选上 · **没学**：存下来的关系要在切开、复制、删除时处处维护，漏一处就错；老项目里也没有这份关系。我们按压在哪一镜上现算，存盘格式不动。

出口：不涉及：没有新增、扩大或挪动会挡住人的保护。方向相反：`ripple` 横跨一段声音、多轨一起靠拢删，以前整个拒绝，现在能做。

**我们哪里绕开了附着片段这个做法**：改之前五处各算各的，都不管别的轨。`timelineOperationRules.ts` 的 `remove`（靠拢只接紧自己那条轨，多轨一律拒绝）、`move`、`trim`、`ripple`（要自己记得带 `includeText`），以及 `closeAllGaps` 里另写的一份接紧。现在都交给 `followShots`。

## 五格

| 格 | 结论 | 证据 |
|---|---|---|
| ★1 用户怎么用 | 当我（或 Agent）挪、裁、删、插一镜，我想字幕、图片、配音还压在它原来那一镜上，以便不用一条条挪回去。真实任务：① 三镜各有一句字幕和一段配音，把第 1 镜拖到第 2 镜后面；② 不要第 1 镜了，后面接上，配乐留着；③ 第 2 镜尾巴裁掉一截，那一截里的字幕别丢。不做：改 ⌫ 和 ⇧⌫ 的含义、复制粘贴、闭合空隙、加轨道、合并图片轨和视频轨。已知坑：每种素材今天只有一条轨，配乐和配音撞上时只能一前一后。指标：真窗口走查里 8 段的位置全对；剪辑评测里带字幕的删镜题从不过变成过 | 量具：`tests/ux/timeline-follow-shot.walk.mjs`；`evals/agent-editing`（T03；#2214 的 T04b） |
| ★1b 连带界面 | 手动：看得见的只有结果，不加任何提示。Agent 回执多三句：一起挪了几条、一起删了几条、谁因为位置被占往后让了；声音比画面长出多少也说一句。撤销还是一步 | 下面「回执样例」 |
| ★1c 老用户 | 存盘格式一个字节不变，归属不存盘，老项目打开就有这个行为，退回上一版照样打得开。老项目里同一条轨上本来就叠着的视频：照样能剪，叠着的算一块，不会因为删了其中一段少掉另一段。外部 Agent 还传 `includeText` 会被拒，拒绝的话里点出参数名 | `timelineSavedForm.test.ts` 用真实 0.24.1 项目；`mcpCapabilityProjection.test.ts` |
| ★2 谁说了算 | 归 `kernel/timelineFollow.ts` 的 `followShots`，只有 `applyOperationRule` 一处调用（概念 `timeline.content-edit`）。这个「1」靠原料保持：每条操作规则只能交出排好的主轨和一张时间对照，碰不到别的轨 | `git grep -n "followShots(" -- src`；`check:concept-owners` |
| ★3 源头无错与单源演进 | 换一种做法：五处各算各的删掉，换成一张对照。对照只能由「收掉这几段时间」和「从这一帧插进这么多」两种拼出来，拼不出「字幕挪了、配音没挪」。没用「存下来谁跟谁」：那样切开、复制、删除处处要维护。以前定的「字幕不跟、要跟自己传参数」不再服务创作者，同一提交删掉 | `D-1223-caption-follows-shot-v3`、`-v4`；`check:self-written`（57870 行，上限 57891 没动） |
| ★4 全状态 | 空时间轴：照旧。成功：四个入口结果相同。做不成的动作：什么都不变，Agent 收到原因。拖动中途取消：回到按下时的样子，不留撤销步。最多：一镜里字幕多到放不下时平分这一镜，帧数还不够就一句一帧往后排。加载、过期、能力不可用：不适用，没有异步和模型参与。不改界面，拍板图不适用 | `timelineManualAgentParity.test.tsx`；`timelineFollow.test.ts` |
| ★7 性能 | 拖动、裁剪每动一下多算一次「谁归谁」，二分查找，不逐条扫。最坏规模 400 段。预算：脚本耗时比上一步高出不超过 10%，帧间隔 p95 ≤33ms | 改前改后对比：同一套拖边缘动作放在 400 段的时间轴上，没超 10%，轮与轮的摆动比差值大，见下表。登记的两个场景单跑：`timeline-trim-history`（24 段）帧间隔 p95 13.8ms（预算 33），`timeline-trim-script-400`（400 段）脚本中位 283ms（预算 450），原始结果 `tests/perf/results/timeline-follow-shot-trim.json`、`timeline-follow-shot-trim-400.json` |
| ★9 验收与回滚 | 见「验收清单与反例」。回滚：revert 这一个 PR，数据不用回退 | 对拍测试；`git revert` |

400 段，拖边缘 2 秒，改前改后交替，每轮 5 次取中位数（同一台机器，2026-12-23）：

| | 脚本总毫秒，各轮 | 帧间隔 p95 |
|---|---|---|
| 改前 | 297 / 309 / 305 | 17.2ms |
| 改后 | 314 / 272 / 334 | 17.0ms |

审查后又改了查找的写法，按同样的办法补量 1 轮：改前 257ms，改后 250ms；帧间隔 p95 15.0ms 和 14.3ms。

## 规矩

一镜 = 一段视频，或者一张没被视频盖住一半以上的图片。归属每次现算：

- **字幕**：开头落在哪一镜，归哪一镜。落在空当里的不归谁。
- **图片**：过半压在一段视频下面，归那一段。跨几段的算背景。
- **声音**：过半压在一镜上，归那一镜；否则算铺底。
- **视频**：自己就是镜头，从不归别的镜头。

| 动作 | 名下的字幕、图片、配音 | 铺底、背景图、空当里的字幕 |
|---|---|---|
| 换次序 | 跟着那一镜走 | 铺底和背景图不动；空当里的字幕跟着那一处的时间走 |
| 插一镜、闭合空隙、`ripple` | 跟着那一镜走 | 从变化处起一起平移；从第 0 帧开始的铺底不动 |
| 靠拢删 | 和那一镜一起删，回执写清几条 | 不删，跟着往前靠；只收真正空出来的时间 |
| 留空当删 | 不动，再放一镜进去正好压在新镜上 | 不动 |
| 左裁、右裁 | 裁掉的那截里开头的字幕挪到新开头或新末尾；图片、声音不动 | 不动 |

撞上怎么办：声音和图片不裁短，先开头的先占，同一处开头的配音先占、配乐往后让；字幕先后不变，前一条的尾巴让到后一条开头。

### 做的时候才定下来的

1. `ripple` 起点切在一段画面中间，照旧拒绝；切在声音中间，那段声音留在原地。
2. `ripple` 指定图片轨时，图片和它名下的跟着挪，视频不动。
3. 声音比画面长出一截这句话，一次修改只说一回，而且只在这次把它弄长了才说。
4. 跟着走会走到第 0 帧以前的，停在第 0 帧，长短不变。
5. 几段一起拖时，它们名下的字幕和配音不算障碍。
6. 工具说明里多一句「Captions, stills and audio follow their shot.」，删掉 `includeText` 省下的字够付它。

### 老项目里同一条轨上叠着的视频

随机操作里加了这种起始片子以后，多查出五处，每处先有红的测试再改：

| 现象 | 影响谁 |
|---|---|
| 长镜头上叠着几段短的，后半段的字幕认不出长镜头 | 老项目 |
| 两段从同一帧开始，删一段，另一段跟着没了 | 老项目 |
| 往叠着的地方插一段、把叠着的换次序，被拒 | 老项目 |
| 给叠着的一镜换结果，被压成 1 帧；切开它，被拒 | 老项目 |
| 一镜里有好几句字幕，裁短以后先后乱了、还压在一起 | 所有项目 |

## 给模型看的契约

| | 改前 | 改后 |
|---|---|---|
| `ripple` 的参数 | `fromFrame`、`deltaFrame`、`trackId`、`includeText` | `fromFrame`、`deltaFrame`、`trackId` |
| 其余操作的参数 | — | 一个字节不变 |
| 工具说明 | — | 多一句「Captions, stills and audio follow their shot.」 |
| 全部工具说明 | 9930 token | 9914 token（上限 10000） |

### 回执样例

三镜各 150 帧，每镜一句字幕，第 1 镜上有一段配音，配乐从第 3 镜开头起。

`{"kind":"move","clipId":"shot-1","startFrame":170}`

```
move_inserted    Inserted in order at frame 150; also shifted shot-2 150->0
followers_moved  Moved along with the shots: 2 captions, 1 audio
```

`{"kind":"remove","clipIds":["shot-1"],"ripple":true}`

```
followers_removed  Removed with their shot: 1 caption, 1 audio
followers_moved    Moved along with the shots: 2 captions, 1 audio
```

### 要用真模型跑的题

- 带字幕、换次序：T03（字幕都在「开场」上，它后移 120 帧，字幕也要后移 120 帧，期望值已改）。
- 带字幕、删镜：T04b（在 #2214 里；改前一步靠拢删过不了，改后一步就过）。
- 不许误伤：T02（只裁短）、T04（删掉的那镜没有字幕）、T08（只改字幕）。
- 带声音：T09、T12（加完声音，画面和字幕不许动）。

## 验收清单与反例

测试：`src/workbench/timeline/kernel/timelineFollow.test.ts`（66 条）、`src/workbench/timeline/timelineManualAgentParity.test.tsx`（28 条）。

| 判据 | 反例（把实现改坏） | 结果（反例红，还原后绿） |
|---|---|---|
| 全部 94 条 | 什么都不做：镜头动了，别的轨不跟 | 红 57 条；其余 37 条本来就该不动 |
| 全部 94 条 | 全部拦下：每个操作都拒绝 | 红 94 条 |
| 配乐从 0 起，第 1 镜拖到片尾，配乐一帧不动；靠拢删第 1 镜，配乐还在 | 两种假实现 | 红 |
| 第 5 镜的配音，删第 2 镜后仍压在第 5 镜上；配音长出半秒照样跟 | 同上 | 红 |
| 图片垫在视频下面，换次序后还垫着；今天能叠的照样能叠 | 同上 | 红 |
| 三镜各配一段等长配音，靠拢删第 1 镜，后两段仍在自己那一镜上 | 同上 | 红 |
| 留空当删，字幕配音不动，再放一镜进去正好压在新镜上 | 全部拦下 | 红 |
| 长镜头上叠着短的，后半段字幕认得长镜头 | 二分改回看每一段自己的末尾 | 红 2 条 |
| 视频从不当跟随者 | 去掉 `ride` 里那一句；去掉 `shotUnder` 里那一句 | 各红 1 条 |
| 一镜里五句字幕，裁短后先后不变 | 收进镜头以后再排序 | 红 1 条 |
| 只收真正空出来的时间 | 按整段收 | 红 2 条 |
| 往叠着的地方插，插到这一叠外面 | 按单段算 | 红 2 条 |
| 叠着的一镜换结果，不被压成 1 帧；照样能切开 | 上限只看下一段；切开算新重叠 | 各红 2 条 |
| 随机两万步：没点名的视频和铺底不丢、各跟各的镜头、字幕不重叠、撤销一步逐字节回来 | 上面各条 | 红 |
| 手拖、右键、Agent、剪辑节点四条路结果相同 | 两种假实现 | 红 |
| 退役的 `includeText` 被拒，拒绝的话里有它的名字 | 静默忽略它 | 红 |

## 走查

- 新增 `tests/ux/timeline-follow-shot.walk.mjs`：真窗口里三镜、三句字幕、一段配音、一段配乐，手拖第 1 镜到第 2 镜后面，按住时、松手后、撤销后各看一次屏幕，再读一遍项目文件；中英文各一次。
- 会碰到这些规则的 9 份也跑了：`timeline-text-track`、`preview-narrow-panels`、`clip-node-editing`、`node-timeline-toolbar`、`timeline-drag-real-shape`、`clip-gesture-ownership`、`timeline-context-menu`、`agent-timeline-ops`、`agent-timeline-receipt`。
- 结果：新走查中文亮色、英文暗色各一次，其余各一次（中文亮色启动，双语的那几份自己会切），全过，截图看过。
