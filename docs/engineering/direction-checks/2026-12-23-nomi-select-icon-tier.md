# 方向检查 · NomiSelect 展开箭头未引用 `ICON_TIERS`

- 日期：2026-12-23
- 分支：`feat/2118-model-more-menu`
- 触及：`src/design/NomiSelect.tsx`

## 1. 这一次
新增「展开更多模型」按钮时手写了 `<IconChevronDown size={14} stroke={1.6} />`，超出 `check:icon-semantics` 规则四基线（`3 > 2`）。

## 2. 哪步本该拦住、为何没拦
本地编码与盲审未在改后立刻跑 `check:icon-semantics`，直到 pre-push 才拦截。

## 3. 根因与改法（源头）
改为直接引用唯一真源 `ICON_TIERS.corner`（`13 / 1.8`），不放宽基线、不加豁免。

## 4. 复查与判据
- `pnpm run check:icon-semantics`：16/16 测试与全仓扫描通过（`src/design/NomiSelect.tsx` 恢复至基线 2 处以内）。
- 后续涉及 `NomiSelect.tsx` 内的图标改造一律引用 `ICON_TIERS` / `ICON_TIER_CLASSES`，不手写数字。
- 复查日：2027-01-23。

## 5. 归属与绕行核查
- 这一整块：设计系统图标四档尺寸与描边规格（下拉箭头固定角标档 `13 / 1.8`）。
- 归谁：`src/design/iconTiers.ts:10-15`（`ICON_TIERS.corner` 唯一真源）与 `scripts/check-icon-semantics.mjs:1` 门岗。
- 我们哪里绕开了它：`src/design/NomiSelect.tsx:460` 在新增「展开更多模型」按钮时直接手写字面量 `size={14} stroke={1.6}`，绕过了 `ICON_TIERS.corner`；本次改为直接引用真源。
