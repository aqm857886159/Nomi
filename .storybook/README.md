# Nomi 组件目录

开始改界面前，在仓根运行组件目录命令。

```sh
pnpm run storybook:catalog
```

这条命令用 Storybook 自己的 CLI 读取组件清单。Gemini 等能执行命令的工具可以直接查，无需启动服务。带上 `--withStoryIds` 可列出每种状态的 ID。将清单中的组件 ID 传给 `docs show` 可查参数和示例。

```sh
node --env-file=.storybook/local.env node_modules/storybook/dist/bin/dispatcher.js tools docs show --id design-nomiloadingmark
```

例如「给素材库加一个正在生成的样子」，目录里的 `NomiLoadingMark` 有 `AssetLibraryGenerating` 示例。素材库的现有用法在 `src/workbench/assets/AssetLibraryPanel.tsx`，文案在调用处从语言包取得。Storybook 输出里的包名 `nomi` 是仓库名。写产品代码时按现有调用点从设计组件源文件导入。

要看实际渲染或用 MCP，运行 `pnpm run storybook`，打开 [本机组件目录](http://127.0.0.1:6006)。支持项目级 `.mcp.json` 的客户端可以连接其中的 `storybook` 条目。开发服务用完即可停止。预览复用产品的样式、字体和 `NomiPreviewHost`。展示确认框宿主的 `Idle` 示例对应应用尚未收到确认请求的状态，通用弹窗的打开态见 `DesignModal`。

## 维护示例

在 `.storybook/stories/` 为现有组件加 `.stories.ts`。用 `meta.component` 引用源文件，在 `args` 填真实参数。要展示插槽或组合控件，用 `createElement` 引用已有组件。现有 CI 的 `lint:ci` 会拒收手写标签、渲染函数和 `.stories.tsx`。组件变更后可用无服务清单核对示例。

## 开发依赖

- Storybook、React Vite 框架和 MCP 插件固定在 `11.1.0`，均为 MIT。它们只作为开发依赖进入锁文件。Windows 专项安装中，锁文件新增包的解包体积约为 28 MiB。
- 仓库命令在 CLI 启动前关闭遥测，配置也关闭遥测和更新通知。MCP 仅监听本机，无需持续运行。
- CI 沿用现有 lint 作业。组件目录、服务和静态构建都按需本机运行。
