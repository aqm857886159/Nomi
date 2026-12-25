# 方向检查：画布日志写之前改了内容，读回来又当画布用

> 2026-12-24。设计卡 `docs/plan/2026-12-24-canvas-log-as-is.md`。

**这一处的全图在哪**：`docs/plan/2026-12-24-draft-to-saved-map.md`。`docs/engineering/seams.json` 的「草稿 → 保存」以前没登记日志这两个目录，这一刀补上。

### 0. 一句话根因

同一份日志当了两样东西：画布事件是恢复用的项目数据，必须一字不差；其余事件是给人看的记录，该遮就遮。类型上没分开，写的人给整份日志加遮字时不会想到「有人把它当画布读回来」，读的人也不知道自己拿到的是改过的。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `bc7aa13bee` 起，强退重开图全坏、字被换 | 遮字加在整份日志上 | 写之前改了内容，读回来当数据 |
| 超 26 万字正文重开只剩头 256 字 | 截断加在整份日志上 | 同上 |
| 小文件丢了，悄悄用旧正文；坏行跳过，后面照用 | 读的一头没有「不完整」这个说法 | 读不出来当成没事 |
| 打开后先到的付费任务编号，强退重开没了 | 「算该存」和「记日志」是两个各自选的开关 | 存了盘、没记日志，被重放盖回去 |
| 关着的项目被写进付费结果，重开没了 | 盘上写口不知道有日志这回事 | 同上 |
| 坏掉的参考点生成，`<path>` 原样发给供应商 | 占位字不是空、也不是地址，付费前的检查认不出来 | 坏了的值看着像好的，一路往下走 |

### 2. 为什么这一类会一直出现

- 重放（2026-06-12）和遮字（2026-12-07）是两拨人隔半年写的，中间没有一处写着「画布事件是数据」。
- 性质测试把事件直接喂给重放，没经过写盘再读回，所以坏了一直是绿的。
- 14 天里 15 次修补都落在存盘那几站，日志这两站是 0 次：不在登记表里，没人数到。

| 铁律 | 落在哪 |
|---|---|
| ⑩ 说的=摆的 | 不适用：没有意图抽取 |
| ⑪ 能选到 | 不适用：没有模型参数 |
| ⑫ 点了=以为的 | **落在这条**：创作者以为「打开还是我停手时的样子」，实际图和字被换过 |

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 遮字规则每加一条，画布就多坏一种字 | 给遮字表加一条，跑「真写入 → 读回 → 重放」，今天会红 |
| 再加一个「只存盘、不记日志」的写口，强退后那一笔没了 | 新写口 `{ persist: true, emit: false }`，今天能编译 |
| 日志断在中间，后半段接到错的底子上 | 删掉中间一行再重开，今天照样重放 |

### 4. 靶子独立性检查

- 靶子是「重开后等于停手时的画布」，由真 0.25.1 隔离窗口里跑出来的现象定，不是本线自己编的。
- 没有「修对了反而掉分」的先例。
- 旧靶子本身有错：性质测试不经过写盘。这一刀先改靶子（走真写入再读回），再改代码。

### 5. 这一整块归谁（P0）

这一整块：强退以后把没存进项目文件的那几笔画布改动接回来
归谁：我们唯一的主人 `electron/events/eventLogRepository.ts`（写和读回）加 `src/workbench/generationCanvas/events/canvasEventReducer.ts`（重放）；规矩照 SQLite WAL https://www.sqlite.org/walformat.html
我们哪里绕开了它：`electron/events/eventLogRepository.ts` `appendEvents` 把画布事件和记录事件一起遮、一起截；`src/workbench/project/workbenchProjectSession.ts` `replayCanvasEventTailAndSealGenesis` 自己挑 `canvas.` 开头的、不管完不完整就重放；`src/workbench/generationCanvas/store/canvasGuards.ts` 允许只存盘不记日志；`electron/projects/repository.ts` `updateProject` 改盘上画布不记日志

**成熟实现对照**

| 层 | 谁 | 它怎么避免 | 我们接什么 |
|---|---|---|---|
| L1 | SQLite WAL（https://www.sqlite.org/walformat.html） | 恢复用的原样写、每条带校验；从头扫，碰到第一个对不上的就停 | 规矩照搬：原样写、碰到第一条不完整的就停 |
| L2 | VS Code 热退出（https://raw.githubusercontent.com/microsoft/vscode/main/src/vs/workbench/services/workingCopy/common/workingCopyBackupTracker.ts） | 备份是单独一份原文，和日志不是一个东西 | 恢复事件和记录事件类型分开 |
| L2 | tldraw（https://raw.githubusercontent.com/tldraw/tldraw/main/packages/editor/src/lib/utils/sync/TLLocalSyncClient.ts） | 只存改动，读不进来就停，不拿坏数据顶 | 小文件丢了要停 |
| L3 | 不适用 | 没有界面 | — |

为什么不直接换成 SQLite 或 IndexedDB：项目是一个能拷走、能放网盘的文件夹，正本是 JSON 文件；为几笔改动再引一个数据库，等于多一份正本。要的是那条规矩，不是那个库。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在重放前把遮过的字猜回来，或给遮字表开例外 | 小 | 会。每加一条遮字规则就要再想一次 | 猜错就是拿错的东西顶上去 | 否 |
| 换做法 | 恢复用的和给人看的在类型上分成两种；读回来只有一个口，碰到不完整的就停；存盘和记日志合成一个开关 | 中：两头各改一处，写口补五处 | 画布这一类不会：喂错类型编译不过，只存不记也编译不过 | 旧版本留下的那几条不用，见设计卡 ★1c | **是** |
| 删掉 | 不要日志，只靠整份存盘 | 小 | 不会 | 强退丢最后几笔；整份存一次中位 87 毫秒，隔 0.3 秒存一次扛不住 | 否，协调已定日志留着 |

### 7. 用户要权衡的核心

日志里会原样留着创作者写过又删掉的字（项目文件和备份本来就有同样的字）；换来强退以后一字不差。协调已定：接受。

## 特征测试清单

- `src/workbench/generationCanvas/events/canvasEventReplay.property.test.ts`：全部动作，真写入 → 读回 → 重放
- `src/workbench/project/projectPersistenceService.test.ts`：真旧项目、真存盘、真重开
- `electron/events/eventLogRepository.test.ts`：半行、坏行、小文件
- `electron/workspace/canvasLogDamageRepair.oldUser.test.ts`：0.25.1 真弄坏的项目，经真的读取打开
