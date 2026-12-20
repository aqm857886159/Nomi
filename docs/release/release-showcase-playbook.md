# 版本亮点发布手册

1. **先录一个有用的变化。** 在真实项目里录制完成一个动作的短循环，裁去私密信息。素材放在 `docs/release-notes/vX.Y.Z/`。有界面文字时按 `zh-CN/`、`en/` 分目录，清单用 `vX.Y.Z/{locale}/demo.mp4`。首尾对齐后运行 `node scripts/prepare-release-showcase.mjs --compress recording.mov docs/release-notes/vX.Y.Z/demo`，得到静音 H.264 和同名 WebP 封面。每个视频小于 3 MB，每张图小于 600 KB。超限就剪短再导出。
2. **只写一份清单。** 填真实版本、日期、双语短标题、一句话创作收益、2–4 张亮点卡、分组改进和有依据的反馈修复。主图用 16:9 或 16:10，主体靠上，底部给标题留空。视频填 `kind: "video"`、MP4 的 `src` 和 WebP 的 `poster`，静态图填 `kind: "image"` 和 `src`。检查主图的封面裁到 21:9 后是否仍看得清。动作可用 `open-canvas/generation`、`open-docs/handbook`、`open-settings` 加设置页签，或 `open-url` 加官网或本仓 HTTPS 地址。用 `node scripts/prepare-release-showcase.mjs vX.Y.Z` 验证。
3. **在应用里验收。** Design Lab 的 `update-reminder` 屏里，`release-showcase-{zh,en}-light` 看下载按钮和本地数据说明，`release-showcase-{zh,en}-dark` 看更新后直达，`release-showcase-ready-zh-dark` 看静态封面与重启。用方向键和两侧按钮切换放大预览，第一次 Esc 回到原按钮，第二次关闭弹窗。再试减弱动态效果、断网、任务阻止重启和 Mac 下载引导。RC 从「设置 › 关于 › 版本亮点」重看本版。旧客户端仍读 GitHub 摘要。
4. **生成、核对并随 RC 提交。** 把下面的版本替换为目标版本。提交清单、真实素材和生成的同名 Markdown。官网按正式 Markdown 枚举版本，直接读取相同的 JSON 投影，单独导出只供核对。晋级时 Markdown 漂移会中止。按[发布流程](../release-process.md)核对两个平台元数据与 GitHub 页面，升级后首次打开只提示一次。

```sh
node scripts/prepare-release-showcase.mjs vX.Y.Z --export-markdown docs/release-notes/vX.Y.Z.md
node scripts/prepare-release-showcase.mjs vX.Y.Z --export-changelog-json
node --test scripts/prepare-release-showcase.node-test.mjs
pnpm run check:release-notes
```

## 已发布样例

[0.25.1 清单](../release-notes/v0.25.1.showcase.json) 已随 `v0.25.1` 切版转为正式清单（无 `preview` 标记）：主图 `hero.mp4` 由官网 `marketing/assets/video/hero-loop.mp4` 经 `--compress` 压缩并选取第 6 秒高对比画布帧作 `hero.webp`；两张双语亮点卡截图存放在 `docs/release-notes/v0.25.1/{zh-CN,en}/`。后续新版本继续按上方第 1–4 步准备真机录屏、文案与日期。
