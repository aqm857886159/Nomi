# 方向检查：失败被 `.catch(() => undefined)` 吞掉（UXC-002/029/030/031/032）

**这一处的全图在哪**：表外。反馈出口的唯一主人是 `src/ui/notificationPolicy.ts` 的 `notify`（设计系统 §4.5 原地 → 状态 → toast → 必须决定）；本批只往里接，不新增出口。

### 0. 一句话根因

「失败」在调用处被 `.catch(() => undefined)` 当成「没事」，界面状态在写之前就先改了、失败后既不回滚也不出声，缺的是「失败必须落到 notify 某一层」这一层的结构约束。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| UXC-002 自动化权限开关 | 先改界面再写主进程，`.catch(()=>undefined)`，开关显示已存 | 吞错 + 乐观更新不回滚 |
| UXC-031 截图快捷键 | `set` 拒绝被吞，开关无反应 | 吞错 |
| UXC-030 提示词复制 | `writeText` 的拒绝被吞，同步 `setCopied(true)` | 吞错 + 先报成功 |
| UXC-029 画布拖入 | 整条导入链路 `.catch(()=>[])` | 吞错 |
| UXC-032 发起生成 | 确认 / 开出价阶段抛错被 `.catch(()=>undefined)` 吞 | 吞错 |
| UXC-043 拖入提示英文界面冒中文 | 模板字符串里的中文不在 check:i18n 任何规则内 | 门岗盲区 |

### 2. 为什么这一类会一直出现

写 `.catch(() => undefined)` 对类型、lint、测试都是合法且最省事的；仓库里还有 79 处同形（审计 raw/swallowed-catch.txt）。没有任何一层要求「catch 里必须交给 notify 或写日志」，所以每个新写的异步调用都可以静默。铁律归属：⑫ 点了=以为的（用户点了开关 / 复制，以为成了，实际没成）。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 其余 70+ 处同形吞错里，还有用户动作路径上的 | `grep -rnE '\.catch\(\(\) => (undefined\|null\|\[\])\)' src` 逐处看是不是用户动作 |
| 新写的中文模板字符串继续在英文界面冒出 | `node scripts/check-i18n-visible-text.mjs`（本批已加棘轮，新增即红） |

### 4. 靶子独立性检查

- 反例由本线写（每处「改坏 → 红、还原 → 绿」），评审由协调另派独立线。
- 没有「修对了反而掉分」的先例；没有评测分数参与。

### 5. 这一整块归谁（P0）

这一整块：用户动作失败后的反馈出口与回滚
归谁：`notify`，src/ui/notificationPolicy.ts:21（设计系统 §4.5）
我们哪里绕开了它：SettingsDialog.tsx（原 :236-250）、ScreenshotHotkeySection.tsx:apply、PromptPreviewOverlay.tsx:handleCopy、canvasStageDrop.ts（importLocalFilesToGenerationCanvas 末尾）、groupGenerate.ts（runGroupGenerate）的 `.catch(() => 吞)`；本批全部改接 notify / reportCanvasFeedback。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 逐处把吞错换成真处理（本批） | 每处一条单测 | 会：其余未触及的吞错点仍在 | 低 | 本批做 |
| 换一种做法 | 加全局吞错拦截器 / lint 禁 `.catch(()=>undefined)` | 新增一个出口 / 要清 79 处存量 | lint 版不会再增；拦截器版又一个家 | 中 | lint 棘轮另起一线（交协调） |
| 删掉 | 删掉吞错的乐观更新 | 失去即时反馈 | 不适用 | 高 | 否 |

### 7. 用户要权衡的核心

要不要把「用户动作路径上禁止吞错」做成 lint 棘轮（会牵出 70+ 处存量逐个看）。本批不做，只修已审计出的用户可见几处。

## 特征测试清单

本批新增并钉住：`useAutomationPolicyWrite.test.tsx`、`ScreenshotHotkeySection.test.tsx`、`PromptPreviewOverlay.copy.test.tsx`、`canvasStageDrop.failure.test.ts`、`groupGenerate.failure.test.ts`、`ClipNode.renderCount.test.tsx`、`check-i18n-visible-text.test.ts`（模板字符串三条）。
