# 空间状态机 · 四层防穿帮架构（H3 空间与连续性唯一权威 · v3.1.0）

> 来源：MiniMax Hailuo 官方 prompt 模板（`[HOLD]` 维持逻辑、40–70 词上限）、官方多人动效指南（`one featured action, small everything else`）、多段真机成片逐帧复盘，以及 v3.1.0 从「零散补丁」升级为「状态机 + 四条物理不变量」的系统重构。

## 一、为什么 H3 容易穿帮（四条底层物理不变量）

H3 是**每段独立生成、零记忆、按词根触发视觉图层**的 Omni-Transformer。历史所有穿帮（分身、融化、双扇门、自己敲自己门、道具瞬移、卡 76% 冻帧）都不是玄学，而是违反了以下 **4 条底层物理不变量**：

1. **拓扑边界不可穿越（H29 / H33）**：人物越过门框/窗框/帘幕会被当成图层 alpha 淡出融化；薄片穿过极窄门缝与深度折叠低姿态会触发物理扩散死锁（卡 76% 或冻帧 1.7s）。
2. **实体坐标与取景半径唯一（H30 / H32）**：同一角色在同一段内未走位就换依托物、翻左右屏位、或未起身就从坐变站，H3 不会帮你“修正”，而是**在旧位留一个旧分身、在新位画一个新分身**；两人相距 >1.5 米却硬塞进中近景，会直接崩比例或复制人影。
3. **静态锁定与动态权限互斥（H31）**：参考图场景标了 `fully_preserved` 且段首锁死门窗不动，镜行里又写开门/开窗/抽屉，H3 为同时满足两条指令会把单扇门分裂成**左关右开的双扇门**；把隔墙画外发声动作词（`knocks / pounding / footsteps outside`）写进画面正文，H3 会直接让屋里主角自己代演。
4. **道具归属连续与落地交接（H22 / H42）**：道具首现不写支撑面会悬浮；前镜在桌面、后镜未写拿取却突然在手中会瞬移；双人手对手直接递接会穿模。

---

## 二、第一层：前置「单段舞台状态卡（Stage State Card）」

> **硬门槛（v3.1.0）**：从「阶段 ③ 分镜」进入「阶段 ④ 英文编译」前，每段必须先填完下方 4 栏极简状态卡（状态卡只供编导与编译对齐，**严禁粘贴进英文投喂正文**）。所有英文镜行只能从状态卡做**合法状态转移**——没登记走位就不许换依托物/左右屏位，没登记起身就不许坐变站，没登记拿取就不许把桌上物件写进手里。

```text
【段 XX · 舞台状态卡（编译前置锁，不进英文正文）】
1. 人物初始态：
   - <Subject 1>：左/中/右屏位 | 依托物 | 姿态(坐/站/倚) | 朝向 | 合法转移(无 / Shot N 起身走至X)
   - <Subject 2>：左/中/右屏位 | 依托物 | 姿态(坐/站/倚) | 朝向 | 合法转移(无 / Shot N ...)
2. 可变机关态（门/窗/抽屉/灯）：
   - 门/窗名称：恒定闭合(locked) 或 变更(mutable @ Shot N)
   - ★ 联动铁律：只要出现 mutable → retention_analysis 场景必标 partially_preserved，段首不把该机关写进 stay in place 死锁句，变更前各镜末尾必写 stays shut。
3. 道具归属账本：
   - 道具名：初始支撑位(桌面/地面/左手/右手/兜内) → 合法转移(无 / Shot N 拿起 / Shot N 放下)
   - ★ 联动铁律：跨人传递一律用「落地放置式」（甲放桌面 → 乙再拿起），禁手对手直递。
4. 画外声源隔离区：
   - 门外/墙外动作：仅写进 overall_soundscape（如 Three heavy knocks sounding on the outer side）
   - 画面正文仅允许：门内可见受迫反馈（如 the closed steel door vibrates three times, the iron chain clinking once）
```

---

## 三、第二层：段首空间锚点卡 + 每镜维持句（HOLD）

### 3.1 全程无门窗开闭变化的段落（`locked` 态）

**必须显式写死 `closed`（闭合态）**，且家具/装饰一律**单数 + 限定位置**（禁 `wall of / rows of / dozens of`，机检 H28）：

```text
The entrance hall holds one closed closed door with its latch chained facing the viewer,
one left fixture at the left of the door, one right fixture on the right wall
and one bare warm bulb overhead; these pieces stay in place for every shot.
```

### 3.2 段内发生开门/开窗/抽屉变化的段落（`mutable` 态 · 防双扇门分裂）

1. **`retention_analysis` 必标 `partially_preserved`**：
   `<Subject 3> (image): partially_preserved — hall walls, left fixture, right fixture and bulb retained; the closed door stays closed in Shots 1 to 3 and swings open in Shot 4.`
2. **段首锚点句只锁死不动的固定物，机关标明“初始闭合”**：
   `The entrance hall holds one left fixture at the left wall, one right fixture on the right wall and one bare warm bulb overhead staying in place throughout; the closed door at the centre starts closed and latched.`
3. **开启前的所有镜头（Shots 1–3）末尾维持句显式写 `the closed door stays shut`**，严禁前镜提前抢跑压门把手；直到目标镜才写开启。

### 3.3 每镜末尾一句正向维持句（HOLD · 机检 H24）

> `Ref2VA` 六段式没有独立 `[HOLD]` 字段，**一律写成每镜正文末尾的最后一句话**，且严禁出现否定词。

| 治什么 | 正向维持句模板（挑 1–2 项） |
|---|---|
| **门窗提前自开** | `the closed door and its iron chain stay shut behind him` |
| **站位/座位漂移** | `the two stools stay at the two ends of the table` |
| **家具自造膨胀** | `the left fixture and the right fixture stay unchanged` |
| **服装/道具变形** | `the square white photograph stays flat in his left hand` |

---

## 四、第三层：景别 × 物理距离 × 同框动作预算硬绑定（H23 / H30 / H32）

官方多人指南：`one featured action, small everything else`。在此之上再加一条**景别-距离物理硬锁**：

1. **单镜正文 ≤70 词**（>75 词 WARN，**>100 词 FAIL**——超 100 词必先丢机位再丢后半动作）。
2. **物理距离决定能不能同框**：
   - 两人相距 **≤1.5 米**（隔小桌、并肩、门厅对峙）：可用中景/过肩双人同框；
   - 两人相距 **>1.5 米**（隔大客厅、门口对屋内）：**禁止强塞进中近景双人同框**，必须拆成单人正反打，或只在全景建立镜交代一次距离。
3. **一镜最多两个人物 `<Subject>`，且只给主表演者写动作**：
   - 第二人**只允许纯静止锚定**（`<Subject 1> stands still by the right wall with both hands in his pockets`）；
   - 严禁给第二人写旁观动态词（`watches him go` / `looks on` / `follows him with his eyes`）——实测直接诱发图层复制分身（H30）。
4. **单人镜严禁提画外人的动作或标签**：门外不入画角色只写 `the woman outside (S1)`，绝不挂 `<Subject N>` 标签。

---

## 五、第四层：跨段零记忆闭环（双通道段缝路由 + 480p 预检门）

纯靠文字复述无法让 `Ref2VA` 100% 记住上一段最后 1 帧的像素细节。跨段防穿帮按场景连续度走**双通道工程路由**：

| 跨段类型 | 推荐生成模式 | 跨段硬操作 |
|---|---|---|
| **A. 同场景强连续动作/对峙**（如起身接逼近、开门接对视） | **上段末镜 1s 定格截尾帧 → 下段 `I2VA / FL2VA`** | 上段末镜必带 `movement stops`（H27）截干净尾帧；下段附《跨段物理交接卡》继承精确左右屏位、门窗态与手持物 |
| **B. 换场景 / 同场景硬切景别**（短剧 80% 常规对话段） | **`Ref2VA`（全片固定图槽不省图）** | 跨段**强制同时换景别 + 换机位角度**（避免同景别微偏移跳帧），段首复述同一张锚点卡与继承后的机关/道具态 |

### 低成本防穿帮生产闭环（H3-Lite 480p 先验门）

1. **先用 `H3-Lite`（480p）跑通全段空间与状态验片**：只看 4 件事——有无分身、门窗有无抢跑/分裂、道具是否瞬移、有无硬烧字幕；
2. **发现穿帮先改「舞台状态卡」再重跑机检（H1–H42 全绿）**，严禁在原稿上叠否定词补丁；
3. **480p 0 穿帮后再切 `H3`（768p/2K）精出**；若 2K 成片仅单镜局部微瑕，优先用局部编辑（Replace / Relight / Revoice，见 `diagnose.md`）定点修复，不盲目整段重抽。

---

## 六、五大真机穿帮取证与机检硬阻断对照（H29–H33 / H42）

> 以下 5 类在 v3.1.0 中已从“历史原句正则”升级为**泛化语义类目 + 状态机校验**，且 H29/H31/H32/H33 全部升级为 **`FAIL` 硬阻断**：

| 机检码 | 级别 | 病灶本质（真机复盘） | 泛化拦截范围与根治处方 |
|---|---|---|---|
| **H29** | **FAIL** | 穿开口半透明融化（真机穿开口实证） | 拦截所有 `steps/walks/passes/slips/exits through/out of` + 门/窗/帘/拱门；改为停在门内扶门或只拍门合上 |
| **H30** | **WARN** | 同框多主体/旁观动态触发分身（段01） | 拦截同镜 >2 人、同标签重复引用、双人同框第二人带 `watches/looks on/follows with eyes`；第二人只写 `stands still` |
| **H31** | **FAIL** | 画外声源动作污染 + 门窗静态/动态冲突（段02/04） | ① 拦截一切门外/墙外 `knocks/pounding/banging/tapping/footsteps outside` 入画面正文（只留门震/链响）；② 拦截一切门/窗/抽屉开启与 `fully_preserved` + 段首死锁冲突 |
| **H32** | **FAIL** | 段内实体状态机漂移（段01 左右同角双分身） | 同时追踪每个 `<Subject N>` 的**依托物 + 左右屏位 + 坐/站姿态**；跨角抢占依托物、同角无走位换依托物、左右屏位翻转、无起身/落座却坐站突变 → 一律 FAIL |
| **H33** | **FAIL** | 物理扩散死锁卡 76% / 冻帧 1.7s（段03） | 拦截一切全蹲/深蹲/双膝跪（`crouches on heels / squats down / deep crouch / kneels on both knees`）及薄物穿窄缝过程；改弯腰半屈膝 + 地面静置结果态 |
| **H42** | **WARN** | 道具归属瞬移 & 手对手递接穿模（v3.1.0 新增） | ① 拦截手对手直接递接（`hands/passes X to <Subject>`），强制落地放置式；② 追踪核心道具“在桌面/地面 ↔ 在手中”状态，无拿取/放下动作直接跳变即告警 |
