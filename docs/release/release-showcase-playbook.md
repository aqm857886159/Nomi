# 版本亮点发布手册

1. **先录一个有用的变化。** 在真实项目里录制完成一个动作的短循环，裁去私密信息。素材放在 `docs/release-notes/vX.Y.Z/`。有界面文字时按 `zh-CN/`、`en/` 分目录，清单用 `vX.Y.Z/{locale}/demo.mp4`。首尾对齐后运行 `node scripts/prepare-release-showcase.mjs --compress recording.mov docs/release-notes/vX.Y.Z/demo`，得到静音 H.264 和同名 WebP 封面。每个视频小于 3 MB，每张图小于 600 KB。超限就剪短再导出。
2. **只写一份清单。** 参考 [0.25.1 排版预览](../release-notes/v0.25.1.showcase.json)，它暂借 0.24.0 截图，日期也是样例。填真实版本、日期、双语主图收益与两句摘要、2–4 张亮点卡、分组改进和有依据的反馈修复。替换素材后删除 `preview`。动作可用 `open-canvas/generation`、`open-docs/handbook`、`open-settings` 加设置页签，或 `open-url` 加官网或本仓 HTTPS 地址。用 `node scripts/prepare-release-showcase.mjs vX.Y.Z` 验证。
3. **在应用里验收。** 用 Design Lab 的 `update-reminder` 屏核对明暗和双语（样例状态 `release-showcase-{zh,en}-{light,dark}`）。RC 用「设置 › 关于 › 版本亮点」看本版，试方向键、放大、Esc、减弱动态效果、断网、进行中的任务和 Mac 下载引导。旧客户端仍读 GitHub 摘要。预览清单不能用于打包或晋级。
4. **生成、核对并随 RC 提交。** 把下面的版本替换为目标版本。提交清单、真实素材和生成的同名 Markdown。官网按正式 Markdown 枚举版本，直接读取相同的 JSON 投影，单独导出只供核对。晋级时 Markdown 漂移会中止。按[发布流程](../release-process.md)核对两个平台元数据与 GitHub 页面，升级后首次打开只提示一次。

```sh
node scripts/prepare-release-showcase.mjs vX.Y.Z --export-markdown docs/release-notes/vX.Y.Z.md
node scripts/prepare-release-showcase.mjs vX.Y.Z --export-changelog-json
node --test scripts/prepare-release-showcase.node-test.mjs
pnpm run check:release-notes
```
