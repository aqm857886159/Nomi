# 快速启动

> 官网图文版新手指南已上线到：<https://nomiaqm.com/quickstart.html>

## 方式一：桌面版（推荐，双击即用）

点文件名下载，下到的都是最新一版：

| 系统 | 适用机型 | 下载 |
|------|---------|------|
| 🍎 macOS | Apple Silicon（M1/M2/M3/M4） | [Nomi-mac-arm64.dmg](https://nomiaqm.com/download/mac-arm64) |
| 🍎 macOS | Intel 芯片 | [Nomi-mac-intel.dmg](https://nomiaqm.com/download/mac-x64) |
| 🪟 Windows | Win 10 / 11 | [Nomi-windows-setup.exe](https://nomiaqm.com/download/windows-x64) |

无需 Docker，无需数据库，无需命令行。项目文件全部保存在本地 `文档/Nomi Projects` 目录。

### macOS 第一次打开被拦？

安装包没有 Apple 签名和公证，第一次打开会提示「未打开“Nomi”」：点「完成」，再打开「系统设置」→「隐私与安全性」，往下找到「安全性」，在 Nomi 那条提示旁点「仍要打开」并确认。macOS 15 起，右键 →「打开」已经过不了这道提示。

只有提示「已损坏」时，先确认安装包来自 Nomi 官方链接，再运行：

```bash
xattr -dr com.apple.quarantine "/Applications/Nomi.app"
```

然后再双击打开即可。

---

## 方式二：源码启动（开发者）

### 环境要求

- Node.js 20+
- pnpm 10+（`corepack enable` 自动安装）

### 启动

```bash
git clone https://github.com/aqm857886159/Nomi.git
cd Nomi
corepack enable
pnpm install
pnpm dev
```

启动后会自动打开 Electron 窗口。无需任何额外服务。

### 打包成安装包

```bash
pnpm build   # 编译前端 + Electron 主进程
pnpm dist    # 打包成 DMG / EXE
```

---

## 启动后第一步：配模型

顶部工具栏 → **模型接入** → 添加供应商。

推荐起步组合：

- **DeepSeek**（文本 AI，用来写脚本、拆镜头）：[platform.deepseek.com](https://platform.deepseek.com)
- **即梦**（文生图）：[volcengine.com/product/jimeng](https://www.volcengine.com/product/jimeng)
- **可灵 / Runway**（文生视频 / 图生视频）

详细接入步骤：[provider-integration.md](provider-integration.md)
