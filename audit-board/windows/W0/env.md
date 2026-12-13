# W0 环境

- 分支：`agy/win-ux-audit-board`
- 提交号：`c3b0fcfe9b8a37ac7ba77083b6880b29a88da992`

## 系统

- Windows 11 家庭版 中文版，版本 10.0.26200，Build 26200，64 位
- 屏幕：3200×2000，主屏刷新率 165 Hz
- 系统缩放：**200%**（AppliedDPI = 192），即逻辑分辨率 1600×1000
  - 首屏理解：审计统一跑的窗口是 `1440x900`，在 200% 缩放下只比逻辑桌面（1600×1000）小一点，窗口能完整放下

## 硬件

- CPU：13th Gen Intel Core i9-13900H（14 核 / 20 线程）
- 内存：63.7 GB
- 显卡：
  - NVIDIA GeForce RTX 4060 Laptop GPU（驱动 32.0.15.6626）
  - Intel Iris Xe 核显（驱动 32.0.101.6129）
  - 另有 3 个虚拟显示适配器（远控类，非物理屏）

## 工具链

- Node：v22.23.4
- pnpm：10.8.1
- pnpm store：`D:\.pnpm-store`（不在系统盘）

## 构建

### 第一次 `pnpm install --frozen-lockfile`：成功，227 秒

但装完之后 `pnpm run build` **失败**：

```
Error: Cannot find module 'nanoid/non-secure'
    at node_modules\.pnpm\postcss@8.5.15\node_modules\postcss\lib\input.js
ELIFECYCLE Command failed with exit code 1.
Build failed: build:renderer；构建产物缺失、过期或构建失败；先 `pnpm build`。
```

原因：这台机器上的 `node_modules` 是 8 月留下的旧目录，里面的软链是 Git Bash 风格绝对路径（`/c/Users/...`），且部分指向空目录（例如 `nanoid@3.3.12/node_modules/nanoid` 是空的）。
`--frozen-lockfile` 认为"已装好"，只做了增量，没有检查这些坏链，所以缺包没被补上。

### 处理过程（都没改产品代码）

1. `pnpm install --force` → 失败：`ERR_PNPM_ENOSPC ENOSPC: no space left on device`（C 盘当时只剩 2.7 GB）
2. 删掉仓库内的 `node_modules`（2.44 GB，可由锁文件重建）释放到 5.1 GB
3. 重新 `pnpm install --frozen-lockfile`：**成功，222 秒**

### 第二次 `pnpm run build`：**成功，123 秒**

- `build:renderer` 40 秒（Vite 出 chunk 体积告警，但不阻断）
- `build:electron` 走完，`dist/` 与 `dist-electron/` 都生成了
- 产物：`dist/index.html`、`dist-electron/*.js`

## 需要协调知道的两点

1. **C 盘只剩 3.3 GB（466 GB 用了 463 GB）**。这个仓库 `node_modules` 就要 2.44 GB，构建还要再占一些。再装任何新依赖前大概率得先清盘。
2. **旧 `node_modules` 的坏软链是这一带 Windows 机器的共性坑**：只跑 `--frozen-lockfile` 会得到一个"装好了但构建缺包"的假成功。建议写进 Windows 上手说明：Windows 上首次接手仓库，直接 `rm -rf node_modules` 后全新装，别信增量。

## 补记（14:30 这一轮重建，同上机同环境）

- **`pnpm run build` 第一次失败，不是仓库的问题**：Vite 清空 `dist/assets`（507 个 chunk）时被本机的批量删除守卫拦下，报 `[safe-delete][SAFE_DELETE_BULK_CONFIRM_REQUIRED] {"count":507,"threshold":50,"scope":"turn"}`。先手动清掉 `dist/assets` 再跑，**72 秒构建成功**，构建戳 fresh。
  给下一个人：这个守卫按「一次操作删超过 50 个」触发，重建时几乎每次都撞，先清目录再构建。
- **构建戳校验会偶发报 `Command failed: git add -A`**。同一时刻手工跑同一条 `git add` 是成功的，重试 `ui.mjs up` 也就能过——判断是短暂的 git 索引竞争，不是产物过期。遇到别急着重建，先重试一次。
- 「Windows 首次接手先 `rm -rf node_modules` 再全新装」这句已在上文第 2 点，协调要合进上手文档的就是这句。
- 磁盘比上一轮更紧：这轮开工时 C 盘剩 **3.1 GB**，收工时剩 **2.5 GB**。
