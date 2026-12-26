# 方向检查：未取回重发提示文案对齐「界面不谈钱」精确放行表（#189）

**这一处的全图在哪**：表外（`src/i18n/locales/generationCommon.ts` ↔ `scripts/check-i18n-no-cost-claims.mjs` ↔ `tests/ux/full-walk/outcomeText.mjs` 的双端同步登记）。

### 0. 一句话根因

`#189` 新增 `generationCommon.spend.resend.unretrieved` 时未去掉「免费 / for free」且未同步登记进 `CHARGE_RISK_DISCLOSURE_EXACT` / `CHARGE_RISK_DISCLOSURE_KEYS`，本地跑 `check:i18n` 时当场命中阻断。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `#189` `generationCommon.spend.resend.unretrieved` | 文案写了「免费 / for free」，且复用了「再发一次可能会再扣一次钱」却未登记进精确放行表 | 新增花钱风险提示未同步走唯一精确放行口 |

### 2. 为什么这一类会一直出现

`spend.resend.*` 下面 `unknown` / `waiting` 的「可能再扣一次钱」靠两处精确清单同步放行（`scripts/check-i18n-no-cost-claims.mjs` `CHARGE_RISK_DISCLOSURE_EXACT` 与 `tests/ux/full-walk/outcomeText.mjs` `CHARGE_RISK_DISCLOSURE_KEYS`，启动时断言键集完全一致），新增同族键时若未同步跑 `check:i18n` 就会漏掉。

#### 三条体验铁律

不适用：本刀仅修正提示文案措辞并补齐既有精确放行表登记，不改变参数传递、模型档案清单或点击预期。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 后续新增 `spend.resend.*` 键若写「免费 / free」或漏登记，会在 `check:i18n` 立即报错 | `pnpm run check:i18n`（含 `check-i18n-no-cost-claims.node-test.mjs` 与词典全扫） |
| 走查监视器 `outcomeText.mjs` 若不同步加键，会在页面弹出重发卡时误报 `cost-claim` | `pnpm exec vitest run tests/ux/full-walk/outcomeText.test.mjs` |

### 4. 靶子独立性检查

- `scripts/check-i18n-no-cost-claims.mjs` 与 `tests/ux/full-walk/outcomeText.mjs` 为仓库既有守卫，非本 PR 新写靶子；键集同步断言（`scripts/check-i18n-no-cost-claims.mjs:194`）确保两边零漂移。
- 改写后的中英原句去掉了「免费 / for free」，仅保留动作事实（「先取消，再点「重新取回」就行 / Cancel, then use "Retrieve again".」）与 2026-11-03 拍板允许的「可能再扣一次钱」风险提示。

### 5. 这一整块归谁（P0）

这一整块：界面花钱风险披露文案与「不谈钱」精确放行表同步机制。
归谁：`scripts/check-i18n-no-cost-claims.mjs:177`（`CHARGE_RISK_DISCLOSURE_EXACT`）与 `tests/ux/full-walk/outcomeText.mjs:93`（`CHARGE_RISK_DISCLOSURE_KEYS`），两处通过 `scripts/check-i18n-no-cost-claims.mjs:194` 强制键集一致。
我们哪里绕开了它：`src/i18n/locales/generationCommon.ts:848,2973` 新增 `generationCommon.spend.resend.unretrieved` 时未同步登记到上述两处精确放行表，并误写了「免费 / for free」。

**成熟实现对照（必填）**：
- **L1（通用标准 / 静态规则）**：[`eslint-plugin-i18next`](https://github.com/edvardchen/eslint-plugin-i18next) 以 AST/词典扫描拦未授权文案，但无法区分 Nomi 独有的「已提交待取回 vs 可能重复扣费」业务风险。
- **L2（同类业务取舍）**：Stripe [`stripe-node`](https://github.com/stripe/stripe-node) 与支付确认流遵循「动作事实 + 幂等警告」，不承诺外部未决请求「免费」。
- **L3（UI/组件原语）**：复用既有 `SpendConfirmDialog` 与 `generationCommon.spend.resend.*` 键族；精确放行表属于仓库既有领域守卫，本次沿用不新建第二套。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 去掉「免费 / for free」并把 `unretrieved` 同步登记到 `CHARGE_RISK_DISCLOSURE_EXACT` 与 `CHARGE_RISK_DISCLOSURE_KEYS` | 精确放行表多 1 条同族键 | 后续新增同类键仍需跑 `check:i18n` 同步登记，但改字/换键仍必红 | 低 | ✅ 推荐 |
| 换一种做法 | 合并 `unretrieved` 回 `unknown` 文案 | 丢失「先取消，再点『重新取回』就行」关键提示，易误导创作者重新花钱 | 不再加键，但损害创作者防双扣费体验 | 中 | |
| 删掉 | 删掉重发弹窗的风险提示句 | 创作者不知再发一次可能重复扣费 | 不适用，破坏核心防花钱语义 | 高 | |

### 7. 用户要权衡的核心

在保持「界面不谈钱」严格词典守卫的前提下，用精确原句登记保住「可先查旧单取回 + 再发可能再扣费」这一防双扣费提示。

## 特征测试清单（动结构前先锁住）

- `src/workbench/generationCanvas/runner/resendOneHome.crossLayer.test.ts`（`#189` 断言弹窗文案取自 `generationCommon.spend.resend.unretrieved`）
- `scripts/check-i18n-no-cost-claims.node-test.mjs`
- `tests/ux/full-walk/outcomeText.test.mjs`
