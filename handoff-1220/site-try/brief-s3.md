目标：官网 /try（中英）让没装 Nomi 的创作者在电脑浏览器里打开一个真的 Nomi 工作台（同一套生产组件，示例项目《黄昏拾忆》），按 6 步导览摸完剧本 → 分镜表 → 画布 → 生成前看价 → Agent → 时间轴，零外网请求、零 Key、零花钱；想真生成就去下载桌面版。手机上不挂工作台，给海报、复制链接和下载。

你是谁：Nomi 协调会话派出的官网实现线 S3。工作目录 <本机路径> agy/site-s3，从最新 origin/main 切出，要在 0.25.0 发版 PR 合入之后）。先读该目录 CLAUDE.md、docs/engineering/design-pipeline.md、docs/design/nomi-design-system.md §1、docs/engineering/design-card.md，跑 `pnpm install` 和 `pnpm run delivery:preflight`。

起点（试验代码，只参考，不照搬目录名）：远端分支 spike/try-playground 不存在，本机分支 `spike/try-playground`（工作树 <本机路径> 试玩挂载 + 只读假桥 + 示例数据（spike-playground.html、src/devlab/spikePlayground*.ts*、vite.spike-playground.config.ts）；78dfdeb21 three.js 四处静态链改按需加载（这一条**不进本线**，另有产品 PR）。试验报告 <本机路径> 有功能覆盖表、体积与 LCP 数据。

拍板依据（用户 2026-12-11「照这个做」）：画布 https://claude.ai/artifact/SCyFQstsRFsNStpJvDDdfb 版本 1796997017-cc76；样张源文件 <本机路径> <本机路径> 已写，照它做；PR 正文要重写成不含本机路径的版本）。

已定的做法（协调定，动手前读懂，有异议先停下报）：
1. 部署：官网是把 main 上提交的 marketing/ 原样上线（协调已比对线上首页与 main 的 marketing/index.html 一致）。所以试玩构建产物提交进 marketing/try/（中英共用一份工作台包，页面外壳分 /try 与 /en/try）。
   - 只在发版时重建：产物里写一份版本记录（版本号 + 源提交）；加一道检查（并进 check:site）——记录里的版本号必须等于 package.json 的 version，否则红。这样发版 PR 一改版本号就必须重建试玩，平时不重建、不随每次改代码变。docs/release-process.md 加一步「pnpm run build:try」。
   - 产物可复现：同一提交构建两次，文件名和内容一致（写测试）；第三方库与模型文件按内容哈希命名，跨版本不变就不产生新文件。
   - 体积：去掉试玩用不到的东西（代码高亮的语言包等，试验产物 490 个文件、32 MB，大头是 3D 人偶 6.6 MB、3D 渲染库 5.0 MB 和几百个语言包）；3D 渲染库和人偶只在点「进入」3D 导演台时才加载。首屏 JS ≤ 1.75 MB gzip（若 three.js 按需加载的产品 PR 还没合，就在报告里写实测值和差距，不在本线改产品源码去凑）。
2. 假桥：唯一一份，放 src/webDemo/（试验里叫 spikePlaygroundBridge）。只实现 `window.nomiDesktop` 里试玩要用的子集；写盘、生成、导出、抠图、联网一律在桥里返回「试玩拦截」结果，由页面弹「这一步在桌面版里会真的生成」卡。桥里不放任何网络实现；页面入口再限制 fetch / XHR / WebSocket / sendBeacon 只许同源（双保险，走查断言外网请求数 = 0）。
3. 产品源码：默认零改动。若某处非改不可（例如生产组件里写死了只有桌面才有的东西），先停下报协调，附「调用方：」表（文件:行 · 现在行为 · 改后行为），不许在产品代码里加 `if (试玩)` 分支。
4. 价格：拦截卡上的预估价从 scripts/marketing/prices.mjs 来（与官网同一个导入），没公开价返回 null → 卡上写「这个模型没有公开价」，不显示 0。金额只说「预估」。
5. 示例数据：一份数据文件（中英各一），修掉试验里看到的问题——节点标题和镜头标签重复（「镜 01」芯片旁边标题又写「镜 01 · …」、时间轴写成「镜 02 · 镜 02 · …」）、导演备注文字卡是空的、3D 场景只有两个方块、试验加的提示条与我们的拦截卡重复（删掉）。图片从 marketing/assets 现有素材裁，不现生图。
6. 功能清单逐条落地：样张「试玩里能摸到哪些功能」四组共 28 条，每条在报告里一行：「条目 · 用到哪个组件 / 哪份示例素材（出处）· 走查哪一步真点到它 · 状态（真点通过 / 缺素材 / 做不到）」。试验只在源码里查过、没真跑过的几条要重点过：声音节点、剪辑节点、视频截首帧尾帧、素材文件夹与 @ 引用（试验里是空的）、流程模板一键套用、「拆成镜头」回放、Agent 问卷与确认卡回放。
   - 需要的视频片段（截首帧尾帧、时间轴播放）：现有素材里没有和《黄昏拾忆》对得上的视频。**不许花钱生成**。先用现有素材把其余做完，这几条标「缺素材」，报告里写清要几段、多长、什么画幅，协调去生成。
   - Agent 回放：只做回放播放器和回放文件格式（从 src/workbench/ai/lane/laneClient.ts 这一层接，试验报告估 1.5–2 人日）。回放内容必须是真模型真跑出来的录制，**不许手写对话冒充**；本线用本机回环假供应商把播放器做通，真录制由协调来录。
   - 做不到的条目，从页面清单里去掉，报告里列出，协调转告用户。页面上的功能清单由这份逐条数据生成，不手写第二份。
7. 页面：/try 与 /en/try 按样张——标题、6 步导览、工作台舞台（顶条「示例项目《黄昏拾忆》 / 改动不会保存，刷新就回到初始示例 / Nomi <版本号> · 真工作台」，版本号从产物的版本记录读，不手写）、第 4 步发送拦截卡、功能四分类、下一步三张卡。首屏先出静态海报 + 「正在打开工作台」，就绪后替换；脚本失败保留海报 + 「打不开？下载桌面版」。窗口窄于 1280 或手机：不挂工作台，按 TryPhone 样张出海报、复制链接（navigator.clipboard，失败提示长按选中）和下载。
8. 同一改动删旧（P1）：首页手画演示画布（scripts/marketing/client.mjs 的 data-demo-canvas 一套、content.mjs 里的演示节点）整套删掉，首页原位置改成链到 /try 的入口；老锚点 /#demo 改跳 /try（_redirects 或页内跳转，选一个，说明理由）。顶栏加「在线试玩」按钮（全站中英，位置按样张：EN 之后、免费下载之前）；对比页里「不登录能体验什么」一行和按钮如果是按路由表渲染的，这时会自动出现，核对一遍。
9. 拍板清单：docs/design/boards/2026-12-11-site-pages/ 加 /try 桌面、/try 手机两份 *.board.json（approval 同 S1 写法），实现截图放 implemented/。

范围：src/webDemo/**（新）、试玩构建配置与入口、scripts/marketing/**、scripts/build-marketing-*.mjs、scripts/check-site*.mjs（加版本与体积检查）、marketing/**、docs/release-process.md、docs/design/boards/2026-12-11-site-pages/**、tests/ux/ 下新增的试玩走查、相关测试。产品源码（src/workbench/** 等）默认不动，见上第 3 条。范围外要动，先停下报协调。

验证：
- `pnpm run build:site`、`pnpm run check:site`、`pnpm run test:site`、`pnpm run check:board-parity` 全绿。
- 新走查 tests/ux/try-playground.walk.mjs（Playwright 开构建产物，本地静态服务，断网只放同源）：6 步逐步点，每步读回一个界面标记；第 4 步按发送 → 拦截卡出现、价格等于 prices.mjs 现算值；功能清单每条「真点通过」的都有对应步骤。断言：外网请求 0、可输入 Key 的输入框 0、控制台错误 0、首屏 JS 体积 ≤ 预算。中英各跑一遍。走查作者本人先把免费版跑一遍绿再交。
- 反例必须红：①往假桥里临时加一个对外 fetch → 走查红；②从 prices.mjs 临时删掉可灵 3.0 → 卡上显示「没有公开价」而不是数字或 0；③改 package.json 版本号不重建试玩 → check:site 红。
- 截图：中英两轨，1440 宽 6 步各一张 + 拦截卡一张，390 宽整页一张，存 <本机路径>
声明：不起窗口（试玩是浏览器里的网页；本线不起 Nomi 桌面窗口，不跑 verify-nomi，用上面的 Playwright 走查代替），报告里写明。

交付：
- PR 正文写设计卡 9 格（从上面的设计卡改写，去掉本机路径）、功能清单逐条表、★7 实测体积与 LCP。PR 正文、提交信息、仓库文件里不写 Nomi-coord、tmp 之类的本机路径。
- 推送前 `git fetch && git merge origin/main`（不 reset、不压缩），正常走钩子（禁 --no-verify），推 agy/site-s3，开 PR，不合并。
- 报告写 <本机路径> PR 号和一句结论。

不许做：
- 不碰 #1873（发版）/ #1874 / #1833 / #1868 系列及其他人的分支和文件；不碰其他 worktree（spike-playground 只读）。
- 不发任何付费请求，不设 NOMI_SPEND_OK，不跑 *.paid.mjs；不手写 Agent 对话冒充录制；不手写价格。
- 不在产品代码里加试玩分支；不留首页旧演示（同一改动删）。
- 同一处试 3 种改法都不过，停下写报告交协调。
