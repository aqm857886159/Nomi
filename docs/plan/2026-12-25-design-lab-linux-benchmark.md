# #120 · Linux 全量截图实验

用 #2321 检验能否看见细微改色，再用同一提交检验误报。只手动触发，不接入合并条件。macOS 仍负责拍板，保留 327 张 PNG 和原有容差。

## 运行

实验分支推送后，在仓库中执行以下命令。第一条固定到 2026-12-25 核过的 #2321 head，第二条用同一 head 做五轮自比。

```sh
gh workflow run full-experience-run.yml --ref test/design-lab-linux-sample \
  -f visual_sample=benchmark -f compare_base=3e0ec42322 \
  -f compare_head=aba6b339fa1de0eb78056d576652549b1887807f

gh workflow run full-experience-run.yml --ref test/design-lab-linux-sample \
  -f visual_sample=self -f compare_head=aba6b339fa1de0eb78056d576652549b1887807f
```

测同仓 PR 的最新提交时，替换为 `-f compare_head="$(gh pr view 2321 --json headRefOid --jq .headRefOid)"`。省略 `compare_base` 会取该提交与 `origin/main` 的 merge-base。显式给定的基准必须是待测提交的祖先。省略 `compare_head` 测的是运行工作流的分支。只用可从仓库历史取得的可信提交。

## 验收

- `Full Experience Run` → `Compare all registered tiles on the same Linux runner`。两端各自构建，使用同一份实验 spec、容器、浏览器和字体。参考图只写临时目录。按注册表核对完整格名，当前是 39 屏 983 格，包含 24 屏待拍板和 9 屏无容差配置的状态。旧 `grid` 只录已有 PNG 的 327 格。
- 从 `linux-visual-sample` 产物读 `outputs/design-lab/relative.json` 和每轮 `pass-*.json`，差异图在 `test-results/<轮次>/`。#2321 预期有变化，`complete` 且 `mismatch` 表示比完并报红。缺格、跳过、重试后才过或渲染失败都不能作像素结论。
- `self` 新录一次，再独立跑五次对照。五轮各比 983 格，每轮 `changed` 为空才通过。不复用本机缓存，不排除不稳定格。任一轮有像素差异仍跑完其余轮次，最终报红。
- Playwright 1.66.0 的 PNG 比较器实测 10×10 纯色图，`rgb(255,255,255)` → `rgb(235,241,246)` 在 `threshold: 0.2` 下即使零像素预算也通过，`0.05` 检出 100 个差异像素，超过保留的 `maxDiffPixels: 40`。同色通过。此项只验证灵敏度，真实误报率看自比。

## 取舍

| 依据 | 采用与舍弃 |
| --- | --- |
| [reg-suit](https://github.com/reg-viz/reg-suit) | 借用 Git 历史选参照的思路。两端现场渲染，无需另建图片发布和存储插件链。 |
| [Argos](https://argos-ci.com/blog/commit-screenshot-baselines-git) | 借用按 merge-base 区分候选和基准的做法。手动实验不需要托管上传和审批服务。 |
| [BackstopJS](https://github.com/garris/BackstopJS) | 沿用参考、测试、差异图分离的流程。现有格子已有取景、时钟和就绪条件，重写场景会多一份注册表。 |
| [Playwright](https://playwright.dev/docs/test-snapshots) 与[阈值定义](https://playwright.dev/docs/api/class-pageassertions#page-assertions-to-have-screenshot-1) | 直接用已有 `toHaveScreenshot` 等待稳定画面、按 YIQ 判色、输出差异图。`visualMode.mjs` 决定模式和容差，`localRelative.mjs` 复用 Git 隔离工作树、同机渲染和结果解析。 |

Ubuntu 24.04 的 [Inter](https://packages.ubuntu.com/noble/fonts-inter) 和 [Noto CJK](https://packages.ubuntu.com/noble/fonts-noto-cjk) 下载包分别约 5 MB 和 60 MB。入库可减少网络等待，但完整包体积大，裁字会引入中文缺字和回退风险，还要维护许可证及版本。两端已从 Fontsource 加载 Inter Variable，但 `tailwind.config.ts` 的首选字族恰好从 Inter 改为 Inter Variable，用后者替代系统 Inter 会干扰实验。保留系统包，实验固定版本并检查字族。两个安装入口都限时两分钟，首次成功即结束，失败只重试一次。
