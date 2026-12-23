# 设计卡：旧一点的 Nomi 打开新版存过的项目，剪完存回去，新版加的东西一样不少（剪辑主线第 2 步）

- 状态：🚧 已实现，待另一条线验收。
- 接在 `docs/plan/2026-12-23-timeline-follow-shot.md` 后面，要先合那一条。这一步先发出去，之后加轨道、整轨静音才敢做：到那时手里还是这一版的人，打开别人用新版剪过的项目，不会把人家的轨道剪没。
- 方向检查：`docs/engineering/direction-checks/2026-12-22-timeline-edit-rules-one-home.md`

```
改动名：读不懂的时间轴内容原样留着    线：I-timeline-keep-unknown    类别：[其他]（不花钱、不长跑、没有新界面，多一条现成样式的提示）
```

## 先查别人

1. **OpenTimelineIO（剪辑工程互通用的开源格式，做得最好的一家：读不懂的东西也有自己的位置，不用谁记得去保）** · [serializableObject.cpp 第 80–107 行](https://github.com/AcademySoftwareFoundation/OpenTimelineIO/blob/8d601ce3c8591942306ffb65d46acddec9c6fb7b/src/opentimelineio/serializableObject.cpp#L80-L107)、[unknownSchema.cpp](https://github.com/AcademySoftwareFoundation/OpenTimelineIO/blob/8d601ce3c8591942306ffb65d46acddec9c6fb7b/src/opentimelineio/unknownSchema.cpp) · 每个对象读完认得的字段，剩下的全放进自己的 `_dynamic_fields`，写的时候一起写回；整个不认识的对象变成 `UnknownSchema`，留着原名、原版本号和全部内容，待在原来的列表位置上 · **改了**：字段、整条、整轨三级都要留，不认识的整条待在原位，不单放到一个「其他」里再接到末尾。
2. **Protocol Buffers** · [Unknown Fields 与枚举](https://protobuf.dev/programming-guides/proto3/#unknowns) · 旧程序读到新字段，写回时照样带着；枚举里没见过的值也留着。官方写明了会丢的两种做法：转成 JSON，以及逐个字段抄进一个新对象 · **改了**：认得的字段、不认得的值（新清晰度、新字幕样式）也算要留的；我们原来的 `loadTimeline` 正是逐个字段抄进新对象，所以改成拿文件原样当底，只往上写改过的字段。
3. **Blender** · [wm_files.cc 第 4794–4819、5081–5090 行](https://github.com/blender/blender/blob/23eeb275b894cde847eb2f3a17d1bb046c4ac9f0/source/blender/windowmanager/intern/wm_files.cc#L4794-L4819) · 用旧版打开新版存的文件照样能改，覆盖时弹框说「This file was saved by a newer version of Blender」「Saving it with this Blender may cause loss of data」，默认按钮是「Save As…」 · **没学弹框，学了留底**：它保不住读不懂的内容，只能每次拦下来问；我们保得住，就不拦，但第一次覆盖前自动另留一份原文件，相当于替创作者按了一次「另存」。
4. **剪映 / CapCut（只有第三方记录，官方没写）** · [capcut-cli 的版本说明](https://github.com/renezander030/capcut-cli/blob/master/docs/version-support.md) · 草稿格式不公开，版本对不上的草稿可能不被读，或者报「内容已损坏」 · **确认了**：不拿版本号决定开不开、存不存。

出口：[wm_files.cc 第 5081–5090 行](https://github.com/blender/blender/blob/23eeb275b894cde847eb2f3a17d1bb046c4ac9f0/source/blender/windowmanager/intern/wm_files.cc#L5081-L5090) · 覆盖会丢东西时不让直接存，转去选一个新位置另存，存好就能继续 · 改变了 `electron/workspace/workspaceRepository.ts` 的 `keepOriginalProjectFile`：原文件另存不成，这次就不覆盖，走现有的「没能保存，改动还在当前窗口里」；磁盘腾出来或占用解除以后，下一次保存自动再试一遍，不用创作者做别的。

**我们哪里绕开了这个做法**：`loadTimeline` 逐个字段抄进新对象，`saveTimeline` 再按这一版的样子从头拼一份。整条读不懂的片段、字幕留得住，但存回去接在末尾；认得的轨和片段上多出来的字段（整轨静音、隐藏、混合方式）、没见过的清晰度和字幕样式、顶层多出来的字段、版本号，全丢；轨的次序也被改成这一版的。现在两处都拿文件原样当底。

## 五格

| 格 | 结论 | 证据 |
|---|---|---|
| ★1 用户怎么用 | 当我用公司电脑上旧一点的 Nomi 打开昨晚在家用新版剪过的项目，我想挪一镜、存回去，以便回家打开时新加的轨道、整轨静音都还在。真实任务：① 新版加了第 4 条轨，旧版把第 1 镜拖到第 2 镜后面，存；② 旧版切一刀、删一段，存；③ 打开看一眼就关。不做：把新版的轨道画出来、放出来、让它跟着镜头走；加轨道、整轨静音这些功能本身。已知坑：看不到的那条轨不会跟着挪，回新版里可能对不上，提示里写明。指标：真窗口里存完，看不到的内容逐字相同、位置不变 | 量具：`tests/ux/timeline-newer-content.walk.mjs`；`src/workbench/timeline/kernel/timelineNewerFile.test.ts` |
| ★1b 连带界面 | 剪辑页顶上多一条提示，能关，关掉只管这一次打开。剪辑动作、导出、Agent 的回执和工具说明都不变。时间轴里该是列表的地方不是列表时，用打开项目时现成的那句「……格式不对，打开时没能放进项目……」，名词写「时间轴」 | `previewNewerContentNotice.test.tsx`；`projectQuarantineNotice.test.ts` |
| ★1c 老用户 | 升级上来的老项目：存出来的字节和以前一样，没碰的部分逐字节不变，不出提示，不多出文件。0.24.1、0.25.0、0.25.1 三份真实老工程各走一遍：读、改一刀、存十次。反过来，这一版存的文件给老版本打开，和以前一样 | `electron/projects/timelineKeepOriginal.test.ts`；`tests/fixtures/old-user-data/projects/v0.25.0-timeline`、`v0.25.1-timeline`（那一版自己的真实函数存出来的） |
| ★2 谁说了算 | 归 `kernel/timelineSavedForm.ts`，读写都只有这一处（概念 `timeline.content-edit`）。读的时候交出一份「文件原样」，存的时候再交回来。要不要另留原文件，也由读的这一步判，随项目记录带给主进程；主进程只管「有这个要求就先留一份」，不懂时间轴 | `git grep -nE "(loadTimeline|saveTimeline)\(" -- src electron ':!*.test.*'`；`check:concept-owners` |
| ★3 源头无错与单源演进 | 换一种做法：原来是「认得的抄出来，存的时候重新拼」，现在是「文件原样当底，只写改过的字段」。以后再加什么字段、什么轨，不用在这里登记一遍，默认就留着。片段带着自己的原样走，切开、复制出来的那段也有新字段。没用「另开一个地方存读不懂的内容」：位置会丢，两边还要对账 | `timelineNewerFile.test.ts`；`check:self-written` |
| ★4 全状态 | 空时间轴、没有认不出的内容：不出提示。有：说一句，能关。只是打开：什么都不写。存成功：旁边多一份 `project.original-timeline-<哈希>.json`，内容没变就不再多。另存不成：这次不存，走现有的保存失败提示，改动还在窗口里，下次保存自动再试。加载、取消中、过期、能力不可用：不适用，没有异步和模型参与。最长文字：英文在 1100 宽的窗口里折行，不截断 | 真窗口截图；`timelineKeepOriginal.test.ts` |
| ★7 性能 | 新增的用户操作只有「点一下关掉提示」。打开和自动保存多了一次按行比对。最坏规模：400 段、每段都带认不出的字段。预算：打开和存盘各自多出的时间不超过 16ms；拖动裁剪的帧间隔 p95 ≤33ms，没有大于 50ms 的长任务 | 见「量过的数」 |
| ★9 验收与回滚 | 见「验收清单与反例」。回滚：revert 这一个 PR，数据不用回退：这一版存出来的文件，字段和次序都来自原文件，别的版本照样读 | `git revert` |

拍板图清单：不适用。提示条用设计系统现成的信息条样式（`nomi-info-soft` 底、一个图标、一句话、一个关闭按钮），没有新组件，协调自批。

### 功能分类
- [x] 新界面 / 改交互
- [ ] 花钱
- [ ] 长跑 / 可打断
- [ ] Agent 行为
- [x] 大数据量 / 画布 / 长列表
- [ ] 生成效果
- [x] 数据格式
- [x] 新增功能 / 性能

## 规矩

**留什么**

| 文件里的东西 | 这一版怎么办 |
|---|---|
| 顶层、轨、片段、字幕、转场上不认识的字段 | 原样写回，字段还在原来的位置 |
| 认得的字段、不认得的值（新清晰度、新字幕样式、新画幅） | 界面上按默认值显示，存的时候写原来的值；创作者亲手改了这一项，才写他选的 |
| 整条读不懂的轨、片段、字幕、转场 | 整条原样，还排在原来第几个 |
| 轨的次序 | 存出来和文件里一样。内存里仍是图片、视频、声音，导出按它决定谁盖着谁 |
| 版本号 | 原样写回，没有就写 1。不拿它判断任何事 |
| 切开、复制带新字段的片段 | 两段都带着 |
| 删掉带新字段的片段 | 一起删，这是创作者要的 |

**算不算「认不出」**：空值、写成字符串的数、首尾空格、超出范围被收进来的数，都不算，老项目里有的是。轨的名字、编号、类型由程序给，不同也不算。

**编号**：切开取 `-split`、复制取 `-copy`、重号改名取 `~2` 时，也避开这一版看不到的轨上占着的编号。改之前会撞：看不到的轨上有一段叫 `shot-1-split`，切开 `shot-1` 就又取一个 `shot-1-split`。

**该是列表、却不是列表**（`tracks`、`textClips`、`transitions`、某条轨的 `clips`，或者整条时间轴不是对象）：这一版没往里放东西，就原样写回；放了，就写这一版的，原样内容走现成的隔离，另存一份，用现成那句话告诉创作者。这时不说「用新版打开还在」，因为不成立。

**另留原文件**：在主进程、同一个项目排队保存的那一段里，覆盖之前读盘上的字节，原子写到旁边。名字是原因加内容的哈希，所以同样的内容只留一份；新版又加了别的，再留一份。`project.backup.json` 照旧轮换，不受影响。

### 做的时候才定下来的

1. 读不懂的内容占着的编号挂在时间轴对象上（`unseen`），跟着每一步编辑走；片段的原样挂在片段上。存盘时剥掉，Agent 看到的内容和改动清单里也没有。
2. 写回以后立刻再读一遍，要和现在的完全一样；对不上（例如淡出会随片段长度收短），就把这一行认得的字段全写成现在的，不认识的照旧。
3. 画布上的「素材还有没有人用」也扫这些内容，新版轨道引用的素材不会被当成没人用。

## 量过的数

（见下方表，2026-12-23，同一台机器改前改后交替跑）

## 验收清单与反例

## 走查
