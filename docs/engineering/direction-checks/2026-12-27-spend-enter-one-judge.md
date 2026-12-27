# 方向检查：回车替创作者点了头（花钱确认框 · Agent 面板付费条）

命中：`SpendConfirmDialog.tsx` 14 天第 4 个 fix、60 天第 12 个；`AgentPanelV4Composer.tsx` 14 天第 5 个；概念「Agent 编辑器的回车动作归属」14 天第 5 个。

**这一处的全图在哪**：表外（一次按键 → 哪个控件收到 → 算不算「点头花钱」）。面板那一半见 `2026-11-27-agent-spend-enter.md`，这次补上确认框这一半。

### 0. 一句话根因

「哪种回车算点头」没有主人：面板付费条自己写了一份（拦连发、拦修饰键、拦选字），确认框一份都没写，看见 `Enter` 就当点头。

### 1. 归类表

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 本次：⌘ 回车发出去，手没松，确认框一弹出来就被连发的回车点掉 | `SpendConfirmDialog` 的 `onKeyDown` 只看键名，不看是不是同一下的连发 | 点头的判据没有主人 |
| 本次顺出来的：焦点在「确认」键上按住回车，浏览器会连着点它，排在后面的下一张卡也被点掉 | 同上 | 点头的判据没有主人 |
| F-G3-2（11-27）空框回车确认付费条 | 当时在面板里单写了一份判据，没有放到两边都能用的地方 | 点头的判据没有主人 |
| dee2e5246a、ba284791cb、70145819d8（12-20）价格按勾选算、每行都要有价、拒绝键叫「取消」 | 卡上显示什么 | 和按键无关，按文件计数算进来的 |
| 01d0d36588、c7265d157f、3e20fe96b1、a3e235a203（12-20 至 12-24）提示词建议菜单、选字、撤销 | 编辑器里的菜单和文稿归属 | 和花钱无关，按文件计数算进来的 |

### 2. 为什么这一类会一直出现

确认框用「焦点落在框本体、不落在确认键上」来防误按，但同一个框又在本体上收回车，等于没防。旁边的注释写着「不该被一个回车顺手按掉」，读的人就以为已经防住了。铁律 ⑫ 点了 = 以为的：创作者按的是「发」，得到的是「发 + 点头付钱」。⑩ ⑪ 不涉及。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 下一张会花钱的卡又自己写一份回车判据，漏掉其中一种（多半是连发） | 数 `src` 里既认 `Enter` 又会付钱的地方：现在只有确认框和面板付费条两处，都问 `isConfirmEnter` |
| 从别的快捷键弹出来的确认（分镜行、画布文字节点、批量）同样被点掉 | 它们弹的是同一个框；`SpendConfirmDialog.test.tsx` 的连发、修饰键、选字三组在主干上全红 |

### 4. 靶子独立性检查

期望来自协调给的原话（「只有确认框弹出来以后新按下的一下单独的回车才算确认」），不是从实现抄的。单测换回主干那份代码要红；真窗口走查用真按键（浏览器自己打的 `repeat`），假供应商计数。「全部拦下」过不了：正常按一下要确认、要发出去。

### 5. 这一整块归谁（P0）

这一整块：一次按回车，算不算创作者对这笔钱点了头。
归谁：我们唯一的主人 `src/workbench/generationCanvas/spend/confirmEnter.ts:11`（`isConfirmEnter`）；「是不是连发」由浏览器标准字段给出：https://www.w3.org/TR/uievents/#dom-keyboardevent-repeat
我们哪里绕开了它：`src/workbench/generationCanvas/spend/SpendConfirmDialog.tsx:136`（主干版）只比键名；`src/workbench/ai/v4/AgentPanelV4Composer.tsx:286`（主干版）另写一份。两处都改成问它。

**成熟实现对照**
- L1 标准：UI Events 的 `KeyboardEvent.repeat`，「按住不放产生的那些按键」就是为这种情况设的，直接用。
- L3 组件：Radix Alert Dialog 打开时把焦点给「取消」键（https://github.com/radix-ui/primitives/blob/main/packages/react/alert-dialog/src/alert-dialog.tsx ，`onOpenAutoFocus` → `cancelRef.current?.focus`），默认回车落在不花钱的那一边。我们没有照搬：正常按一下回车就确认是现有用法，要保住；而且焦点给「取消」键，连发的回车会替他点「取消」，刚弹的卡一闪就没了。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 只在确认框里加一句 `event.repeat` | 最少 | 会：两份判据继续各长各的，修饰键、选字还漏着 | 低 | 否 |
| 换一种做法 | 判据收成一个函数，两处都问它；连发落在「确认」键上也拦 | 一个小文件 | 这两处不会；新写的卡用同一个框就自动带着 | 低 | **是** |
| 删掉 | 确认框不认回车，只能用鼠标点 | 键盘用户每次都要伸手 | 不会 | 丢掉现有用法 | 否 |

### 7. 用户要权衡的核心

键盘确认照旧快，代价是 ⌘ 回车发完要松手再按一下。

## 特征测试清单

- `src/workbench/generationCanvas/spend/SpendConfirmDialog.test.tsx`：连发不确认、⌘ / Ctrl / Shift / Alt / 选字不确认、正常按一下只确认这一张。
- `src/workbench/ai/v4/agentPanelV4SpendEnter.test.tsx`：面板付费条原有的行为不变。
- `tests/ux/storyboard-first-frame-false-alarms.walk.mjs` D 段：真窗口里 ⌘ 回车发、按住两秒，卡还在、假供应商收到 0 次；再按一下才发。

复查：2027-01-10，量具 `node scripts/fix-churn.mjs src/workbench/generationCanvas/spend/confirmEnter.ts src/workbench/generationCanvas/spend/SpendConfirmDialog.tsx`；再出现一条「没点头就花了钱」即重开。
