# 方向检查：画布走查裸外接盒起手点导致间歇/确定性失败（RW）

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

**这一处的全图在哪**：表外（走查测试与门岗，不涉及生产渲染逻辑；相关门岗为 `scripts/check-canvas-gesture-determinism.mjs`）。

### 0. 一句话根因

`tests/ux/canvas-drag-pan-gestures.walk.mjs` 多处拖拽起手点仍直接用 `locator.boundingBox()` 做几何偏移算术，未经过舞台裁切与顶层命中真源 `findNodeHitPoint`，且确定性门岗 `scripts/check-canvas-gesture-determinism.mjs` 未扫描该走查文件、也未拦截 `mouse.move` + `mouse.down` 拖拽起手算术坐标。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `5b5ef10cf`（14 天内第 1 个 fix） | `canvas-drag-pan-gestures.walk.mjs` 摆位与选择未清前序选中态、小窗舞台未留右侧空位 | 走查手势起手/几何假设脱离真实可见舞台 |
| `05aa5e903`（14 天内第 2 个 fix） | 步骤 ② 平移笔画终点越出可见空地扫到右侧 Agent 拖柄 | 走查手势坐标未取可见区域真源 |
| 本次 `main` QG `51045893804` & `PR #2154`（14 天内第 3 个 fix） | 行 868–889 为给 `imageNode` 右侧腾空左移画布时，顺手把 `videoNode` 推出左侧工具栏后方，且用裸 `.boundingBox()` 静默点空；后续 `panDirection.y < 0`（`-59px`）叠加步骤 ⑩ 中键 `-60px` 又把 `videoNode` 顶边推入顶部标题栏 `y < 44`，行 1317 裸中心起手按在 `.generation-canvas-react-flow` 外导致空格+左键平移 `Δx=0`。同行 1152/1163 也用裸 `.boundingBox()` 偏移起手 | 走查拖拽起手点未校验舞台裁切与顶层命中 |

### 2. 为什么这一类会一直出现

`tests/ux/_canvasHit.mjs` 早已沉淀了唯一命中真源 `findNodeHitPoint`，但 `scripts/check-canvas-gesture-determinism.mjs` 只覆盖了 `tests/ux/canvas-performance-benchmark.e2e.mjs` 与 `tests/ux/canvas-perf`，且只拦 `mouse.click(...)` 里的算术表达式，不拦 `mouse.move(...)` + `mouse.down()` 的拖拽起手点。于是 `canvas-drag-pan-gestures.walk.mjs` 里仅把 `click` 换成了 `findNodeHitPoint`，剩下 3 处拖拽起手点（行 889、1152/1163、1320）继续靠运气穿过 Linux 1280×800 视口。

#### 三条体验铁律

| 铁律 | 适用性 | 证据 |
|---|---|---|
| ⑩ 说的=摆的 | 不适用 | 本次为走查起手点命中与门岗覆盖缺陷，无参数/意图草稿差异 |
| ⑪ 能选到 | 不适用 | 无模型参数清单缺失 |
| ⑫ 点了=以为的 | 适用 | 走查模拟真人按下节点开始拖拽/空格平移，必须经 `findNodeHitPoint` 验证最顶层实际命中的是节点本体（非顶部标题栏或浮层），再记录位移/平移结果 |

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| `canvas-drag-pan-gestures.walk.mjs` 在 `panDirection.y < 0` 的任意 CI 运行上会继续必现 `空格+左键压在节点上仍然平移画布（不是拖节点） — Δx=0` | `main` QG `51045893804` 两次均在 `平移笔画 (818, 172) → (700, 113)` 后必现 `Δx=0` |
| 同文件行 889（摆位 `videoNode`）和行 1152（`crossDrag` 拖未选中 `imageNode`）在更窄视口或节点微调后也会静默点空 | 扩展 `check:canvas-gesture-determinism` 扫描该文件后立即红报 3 处 |

### 4. 靶子独立性检查

- 失败断言本身正确：空格+左键按在可见节点上确实应平移画布 `Δx <= -40`。
- 错的是走查没有真正按在可见节点上（按在了 `ShellTopBar` 顶部标题栏里），不是产品逻辑。证据：`PR #2184` 同代码、仅因步骤 ② 向下平移 `+59px` 即通过（`Δx=-60`）。
- 本次只修走查取点并升档门岗，不放宽断言、不改动生产代码。

### 5. 这一整块归谁（P0）

这一整块：画布走查节点命中点选取与拖拽起手确定性守卫
归谁：我们唯一的主人：`tests/ux/_canvasHit.mjs`（`findNodeHitPoint`）与 `scripts/check-canvas-gesture-determinism.mjs`
我们哪里绕开了它：`tests/ux/canvas-drag-pan-gestures.walk.mjs` 行 889、1152/1163、1317/1320 绕开 `findNodeHitPoint` 直接对 `.boundingBox()` 做算术偏移起手；`scripts/check-canvas-gesture-determinism.mjs` `SCAN_TARGETS` 漏掉该文件且缺少 `mouse.move` + `mouse.down` 起手算术规则。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 只在行 1320 前加一个 `wait` 或手调平移偏移量 | 小 | 会；只要视口或 `panDirection` 再变，行 889/1152/1320 照旧点空 | 高 | 否 |
| 换一种做法 | 全部 3 处拖拽起手点统一改用 `findNodeHitPoint`（`tests/ux/_canvasHit.mjs`），并将 `tests/ux/canvas-drag-pan-gestures.walk.mjs` 纳入 `scripts/check-canvas-gesture-determinism.mjs` 硬零扫描，新增 `coordinate-only-node-drag-start` 规则（硬零） | 低 | 同一文件不会再出现裸外接盒算术起手；后续可扩展至更多走查 | 低 | **是** |
| 删掉 | 删掉「空格+左键压节点平移」断言 | 无 | 丢掉真回归防线，不可接受 | 高 | 否 |

### 7. 用户要权衡的核心

花一次极小改动把 3 处裸坐标起手全收口到 `findNodeHitPoint` 并用硬零门岗守住，换掉主干 `Core Flow Smoke (used)` 反复误红、堵死队列的摩擦。

## 特征测试清单（动结构前先锁住）

- `scripts/check-canvas-gesture-determinism.test.mjs`（先补负例 + 正例并验证门岗对改动前的 `canvas-drag-pan-gestures.walk.mjs` 必红）
- `tests/ux/canvas-drag-pan-gestures.walk.mjs`（本地 `used` 夹具端到端复跑）
