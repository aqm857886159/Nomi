# 时间轴快捷键的编辑权限

表外。创作者点过顶栏后仍能播放、逐帧和复制，片段位置和数量保持原样。再点片段或预览画面，下一次按键就能剪片。输入从 `shortcutSurface.ts` 记录的落点，经 `timelineShortcuts.ts` 到时间轴面板、剪辑节点或原生剪贴板事件。

## 0. 根因

键表只要求给出动作，分发器丢掉绑定后又凭键名和动作猜编辑权限。增加组合键可以完全跳过这一步。

## 1. 对照

| 案例 | 漏掉的步骤 | 共同原因 |
| --- | --- | --- |
| 9f50921017 之前的删除键 | 能解析却没执行 | 绑定和后续处理可以各改各的 |
| 第 8 站顶栏后 ⌘D、⌘B、左右微移 | 能执行却没查最近落点 | 同上 |
| 原生复制 | 和剪切、粘贴一起被挡 | 事件入口自行决定权限 |

## 2. 为什么会漏

铁律 ⑫。片段选区在点过顶栏后仍存在，用户没打算继续改片。实现阶段的 `Binding` 没要求说明是否要先点编辑区，测试又只核了组合键解析结果。⑩、⑪ 不涉及。

## 3. 可证伪的预测

- 保留旧分支，给改片动作换组合键仍能越界。用 `timelineShortcuts.test.ts` 对照点顶栏、片段和预览后的实际帧区间。
- 一概拦截会使播放和再次点片段后的编辑失效。修前按协调给的用例验证，旧分发漏了六种按法，全部拒绝时九条归属测试都失败。
- 2027-01-08 复查。漏填权限应在编译期失败，以上用例和剪贴板测试应全部通过。若标错值导致再犯，重开并把动作与可用上下文做成判别联合。

## 4. 判据

协调的 macOS 走查先发现。修前第 8 站读回多出一段 330–420 帧的副本。微移选前方有空隙的第三段，分割落在第 270 帧，先验明两种动作均能落盘。旧的复制测试与本轮只读要求冲突，改用复制得到的有效记号同时验证离开后不能贴、回到时间轴能贴。

类型负例已实测。只从 `duplicate` 行移除 `requiresEditingPress`，运行 `tsc -p tsconfig.app.json --noEmit` 得到 TS2741（Binding 缺少必填属性 requiresEditingPress）。按字节恢复后同一命令退出 0。

## 5. 归属

这一整块：快捷键是否要求创作者刚点过编辑区。
归谁：src/workbench/timeline/timelineShortcuts.ts:51 的 Binding 逐项声明，落点事实仍由 src/workbench/shortcutSurface.ts:65 提供。
我们哪里绕开了它：修前 timelineShortcuts.ts:164 按字母正则和动作补名单，第 205 行对三种剪贴板事件一律要求落点。

采用 [W3C 原生剪贴板事件](https://www.w3.org/TR/clipboard-apis/#clipboard-events)，保留文本选择的优先权。[VS Code](https://github.com/microsoft/vscode/blob/main/src/vs/platform/keybinding/common/resolvedKeybindingItem.ts) 把适用条件与命令放在同一绑定上。[ProseMirror](https://github.com/ProseMirror/prosemirror-keymap/blob/master/src/keymap.ts) 将按键和命令交给编辑器的事件处理器。Nomi 同时挂载预览页和画布页的时间轴，还要把预览画面计入最近落点，不能只看焦点。按 `timeline-track-controls` 的登记在 2027-01-19 复查候选控件能否共享跨面落点和撤销历史。

## 6. 取舍

| 方案 | 代价与结论 |
| --- | --- |
| 接编辑器键表插件 | 仍需另写双宿主归属和剪贴板规则，增加一次映射 |
| 继续补名单 | 新动作还会漏，组合键换绑也会改变权限 |
| 删除二次推断，给绑定加必填布尔值 | 采用。沿用原按键、帮助和历史分派，无存量数据迁移。类型能拦漏填，行为测试核对取值 |

## 7. 创作者的取舍

离开编辑区后要再点一次片段或画面才能改片。播放、导航、缩放和复制不增加点击。画布全选仍由当前操作面接手。

特征测试见 `timelineShortcuts.test.ts`、`timelineClipboard.test.ts`、`timelineViewport.test.tsx` 和 `shortcutSurface.release.test.ts`。
