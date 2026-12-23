# 跨进程那座桥的替身，要丢掉真桥会丢的东西

> 📎 教训 · 首次记录 2026-12-23 · 状态：现行（窗口替主进程办事这一条已由类型固化：`electron/shared/capabilityApplyReply.ts`）
> **触发场景**：窗口、preload、主进程之间要传「失败的种类」；测试里自己写了一段来代替 IPC 或 contextBridge。

**结论**：错误跨过 `contextBridge` 只剩一句 message，`code` 之类自己加的字段都没了。要让另一头分情况处理，就在出发的那一侧把失败收成普通数据再过桥，不靠抛错带码。测试替身照真桥的规矩丢字段；能用真代码的那一段就用真代码。

**为什么会踩**：
- 外部写进来时，主进程以为项目已经打开，窗口其实还没接手完。窗口用一个带码的错误说「不在我这儿」，主进程认出这个码就该等一下再问。
- 单元测试的替身在同一个世界里直接读错误上的码，全绿。真窗口里码在 preload 那座桥上就没了，主进程当成最终失败，外部那次写被拒绝。
- 查出它的是真窗口走查：把打开项目的回答按住几秒，再放开。

**怎么用**：
- 处理器的返回类型写成「办成了 / 没办成，附原因」，让过桥的只有数据；主进程自己的错误类在桥的另一头才造。
- 替身过一遍 `value instanceof Error ? new Error(value.message) : structuredClone(value)`。
- 反例：把「先收成数据」那一步去掉，场景测试要红。

**出处**：
- `src/workbench/capability/externalWriteWhileOpening.test.ts`「the main process already counts it as open but the window has not taken over yet」。
- 同一条规矩的先例：`electron/shared/surfacePortBinding.ts` 的错误归一、`electron/shared/contracts/ipcInvokeFailure.ts`。
