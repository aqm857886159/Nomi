# REV-H5-27AE-01 窗口导航方向检查

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

**这一处的全图在哪**　表外。基线 `64c07fcc9`。主窗、菜单、浮层和转换窗 → `installWindowNavigation` → 页面导航、服务端重定向或新窗 → 留在允许范围、取消或交给系统浏览器。转换窗必须能跑已有工作流，不能被服务器带到别站或唤起浏览器。

### 0. 一句话根因

验收只问窗口是否装了策略，漏问每种跳转能去哪，还把静默拒绝外链当成了允许子路径的依据。

### 1. 归类表

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 09aa988b5 → REV-H5-27AE-01 | 四窗共用页面导航监听，转换窗首次加载收到 302 时没有对应监听 | 事件覆盖 |
| 710a3e563 | 补 file 主机比较和 webContents 加载扫描，仍只验绑定与单次目标 | 检查范围 |
| 9c6fc7eb1 | 集中会话权限和调试开关，授权表不决定页面落点 | 权责边界 |
| 41873cf52 | `scripts/pre-push-gate-table.mjs:105` 声称已满 800 行，基线 `git show HEAD:scripts/pre-push-contracts.mjs \| wc -l` 实为 614 | 豁免依据失实 |

### 2. 为什么这一类会一直出现

最早漏在设计。外链去向与窗口内允许的路径是两个独立决定，旧接口只给一个开关。验收又只模拟页面发起的导航，安装顺序正确也能漏掉下一跳。⑩、⑪不涉及模型参数，⑫不适用于后台自动加载，直接观察取消行为和系统外唤。

### 3. 不改结构的预测

| 预测 | 验证 |
|---|---|
| 首次加载跨源 302 未取消 | 对转换窗发出跨源 will-redirect，检查 preventDefault |
| 新增静默窗口会多出子路径权限 | 对未授权子路径的 deny 窗口发出 will-navigate 到 /app/workflows，检查取消 |

### 4. 靶子独立性检查

协调线提供回归及红灯结果，本线独立核对基线与断言。合法子路由必须放行，跨源、相似前缀和默认未授权子路径必须取消，后台外唤为零。未见修对反降分。安全门检查全仓受控 JS/TS 和 nightly 清单，CI 分档应据实际输入说明，不能靠手填行数。

### 5. 这一整块归谁（P0）

这一整块：BrowserWindow 入口范围与外链处理。

归谁：Electron 43.4.1 WebContents 负责事件和取消（`node_modules/electron/electron.d.ts:17728`），Nomi 各窗用途由 `electron/windowNavigation.ts:5` 统一执行。

我们哪里绕开了它：`electron/comfyuiGraphConvert.ts:99` 主动加载后，`electron/windowNavigation.ts:18` 只接 will-navigate，行 38 用 deny 推断子路径资格。

**成熟实现对照**　[Chromium NavigationThrottle](https://chromium.googlesource.com/chromium/src/+/main/content/public/browser/navigation_throttle.h) 分开初次请求与重定向回调，[Electron WebContents](https://github.com/electron/electron/blob/v43.4.1/shell/browser/api/electron_api_web_contents.cc) 把跳转交给可取消事件。直接接 Electron，只有哪些窗口需要 ComfyUI 部署子路径由产品声明。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 复发入口 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 只给转换窗补重定向判断 | 两份判断 | 新静默窗 | 继承子路径权限 | 否 |
| 换一种做法 | 本轮主进程将两事件交同一判定，仅转换窗显式允许子路径 | 多声明一个权限 | 新事件绕开入口 | 需核实真实重定向 | 是 |
| 删掉 | 删除子路径许可，只留入口页 | 老部署须改根路径 | 仍漏重定向 | 工作流转换中断 | 否 |

### 7. 用户要权衡的核心

让转换窗显式申请现有部署需要的路径范围，创作者无需改配置，其他窗口也不会因关闭外链而扩大权限。

## 先查别人

- **依赖里已有？** `node_modules/electron/electron.d.ts:17606-17745` 已提供 `will-navigate` 与 `will-redirect` 事件参数 `details.url` 和 `preventDefault()`。
- **仓库里已有？** `electron/windowNavigation.ts:5` 已有统一的 `installWindowNavigation` 入口，本次复用同一守卫函数并拆离 `allowSubpaths`。
- **生态里已有？** [Electron Security Checklist](https://www.electronjs.org/docs/latest/tutorial/security) 与 [Electron `webContents` 源码](https://github.com/electron/electron/blob/v43.4.1/shell/browser/api/electron_api_web_contents.cc) 明确要求同时拦截导航与服务端重定向。
- **TikHub 自媒体里怎么说？** 不适用：本项为桌面主进程安全边界修复（Electron 重定向拦截），非创作者交互/内容趋势问题。
- **结论**：直接复用 Electron 原生 `will-navigate` / `will-redirect` 事件，仅由 `electron/windowNavigation.ts` 声明窗口级子路径策略。

## 特征测试清单（动结构前先锁住）

`electron/windowNavigation.test.ts` 双事件矩阵，协调线报告旧实现和全拦均红。另用 Electron 隐藏窗口连接两个本地 HTTP 服务，同源 302 到达工作流页，跨端口 302 被取消，目标服务收到 0 次请求。2027-01-06 复查两事件、旧 file 异主机案和合法子路由，任一误放、误拦或后台外唤即重开。
