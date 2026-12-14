# 类根因复盘：测试临时目录门岗

## 0. 一句话根因

临时目录创建分散在走查脚本和测试辅助脚本中，门岗只扫描 node:test 文件，导致同一类系统临时目录漏检并反复修补。

## 1. 归类

| 提交 / 问题 | 直接原因 | 类根因 |
|---|---|---|
| 走查脚本直接调用 `mkdtempSync(os.tmpdir())` | 创建入口绕过共享助手 | 扫描边界只覆盖少数文件后缀 |
| 本轮迁移 | 共享助手已存在但调用者未统一接入 | 通用临时目录能力缺少单一静态 enforcement boundary |

## 2. 结构性结论

共享助手继续作为唯一系统临时目录分配边界；静态门岗扫描 `scripts/**/*.mjs` 与 `scripts/**/*.ts`，并保留调用方 scratch root、Vitest 全局工作区和共享助手本身的白名单理由。新增反例测试固定绝对 `/tmp` 调用，防止扫描回退。

## 3. 预测

| 预测 | 验证 |
|---|---|
| 新增走查脚本的系统 `mkdtemp*` 会被门岗点名 | `pnpm run check:test-temp-static` |
| helper 限定调用或漏 import 会被点名 | 同一门岗的 helper import 测试 |

## 4. P0 / 现成方案

这是测试基础设施边界，不是产品领域能力。Node `fs.mkdtemp` 是底层标准，但没有项目级登记与失败清理语义；现成库无法替代本仓库的注册、进程退出清理和跨测试生命周期约束。因此保留薄共享助手，接入标准 API，拒绝继续复制实现。

自写登记 `gate-family` 仍处 `under-review`：它绑定本仓库门岗族谱、冻结基线与提交判据，现成 CI/Policy 库无法表达这组关系；目标日期为 2026-11-01，届时复评并在能保留棘轮语义时迁移。

## 5. 用户权衡

维护者多写一次 helper import，换取走查和 node:test 的临时目录在失败、超时、进程退出时有一致回收与门岗覆盖。

## 特征测试清单

- `scripts/check-test-temp-static.node-test.mjs`
- `scripts/_test-temp.node-test.mjs`

## 2026-10-11 追加：测试改写被跟踪源文件

### 0. 一句话根因
测试对真实仓库里被跟踪的文件有写权，「写坏再还原」在并发和被杀时兜不住；门岗只认 `repoRoot` 等几个名字、且不跟变量别名，所以漏检。

### 1. 归类
| 问题 | 直接原因 | 类 |
|---|---|---|
| 推送前钩子并发跑两个门岗，`check-ipc-sender-binding` 误报 `electron/main.ts#registerIpc` 中的发送方校验，单跑却绿 | 其自测原地改写 `electron/main.ts` 再写回，另一个进程读到被改坏的瞬间。现由 `scripts/check-ipc-sender-binding.test.mjs#fixtureRoot` 隔离副本 | 测试写被跟踪文件 |
| `check-source-nul-bytes.test.ts` 往仓内写探针 | 门岗扫的就是仓库 | 同类，但只新建不入库文件，登记例外 |
| `parameterReachability.test.mjs` 写 `artifacts/` 覆盖表 | 证据产物 | 同类，gitignore 目录，登记例外 |
| 早上的 `gate-mutation-harness` 原地改生产文件 | 同上 | 同类（已先修） |

### 2. 为什么一直冒
扫描只认 `repoRoot` / `REPO_ROOT` / `repositoryRoot` / `process.cwd()` 直接写在调用里的写法；`const target = path.join(process.cwd(),…)` 再写 `target` 就看不见。本次已补变量别名（按函数作用域）。

### 3. 预测
- 路径由 `root` / `ROOT` 之类别的名字拼出的测试（粗筛约 17 个文件）里，仍可能有写被跟踪文件的，门岗目前看不到。验证：逐个核对，或把根名字识别改为「由 `import.meta.url` / `__dirname` / `cwd` 推出的路径变量」。
- 新增测试若用别的写法（`fs.promises`、子进程里写）仍可能漏过。

### 4. P0 / 现成方案
测试隔离不是领域能力。成熟做法是「在临时副本上跑」，已有 `makeTempDir`；扫描用现成的 TypeScript 语法树，不再自写解析。

### 5. 方案对比
| 方案 | 说明 | 代价 |
|---|---|---|
| 接入 | 测试进程用只读挂载 / 沙箱文件系统 | Windows 上没有现成轻量方案，成本高 |
| 补（推荐） | 扫描补别名 + 被扫门岗加 `--root` 让自测用临时夹具 | 改动小，语法层拦截，不是沙箱 |
| 删 | 删掉这些自测 | 失去「门岗真会红」的证明，不可取 |

### 6. 结构性结论
测试一律不许写被跟踪文件，只许写临时副本；`check:test-temp-static` 管住（含别名）。

**用户 2026-10-11 拍板：同意。**
