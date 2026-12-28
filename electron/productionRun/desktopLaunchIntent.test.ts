// Issue #1629 & #1754 类回归测试：桌面进程启动身份与 second-instance 叫回判据。
//
// 目的（P2 判据 3）：
//   1) 外部宿主（如 ChatGPT Desktop 启动 Codex 的本地 MCP 配置）剥离 ELECTRON_RUN_AS_NODE 与
//      NOMI_MCP_STDIO 时，只要 argv 指向 MCP stdio 入口脚本（mcpNodeLauncher.js / mcpHttpForwarder.js /
//      mcpServerEntry.js）或显式 --mcp-stdio，进程必须被识别为 mcp-stdio，绝不抢单实例锁；
//   2) Issue #1754 冷启动情形：若外部宿主同时剥离 env 与 MCP 脚本参数直接拉起 Nomi Helper（含
//      argv[0] 简写/相对路径但 execPath 为 Nomi Helper、Nomi Preview Helper 或子 Helper 变体），
//      Nomi Helper 永远不是合法的交互/后台桌面主程序，必须归类为 unexpected-helper-main 并零锁零窗退出；
//   3) 老用户不重配（★1c）：已写入宿主配置里的旧 mcpNodeLauncher.js / mcpHttpForwarder.js 路径
//      在 macOS（Nomi Helper）和 Windows/Linux（Nomi.exe）下均自动命中；
//   4) 已有桌面实例收到 second-instance 时，后台 MCP / Helper / 后台冷启锁竞争绝不恢复或聚焦已收起的主窗；
//   5) 正对照：用户显式打开应用（Nomi / Nomi Preview / 开发态 Electron / Nomi.exe）或 nomi:// 深链
//      必须正常归类为 interactive-desktop 或叫回主窗（保证「全部拦下」与「什么都不做」都红）。
import { describe, expect, it } from "vitest";

import {
  BACKGROUND_LAUNCH_ARG,
  MCP_STDIO_ARG,
  classifyProcessLaunch,
  classifySecondInstance,
  findDeepLinkArg,
  isBackgroundDesktopLaunch,
  isDesktopMainLaunch,
  isMcpStdioLaunch,
  isUnexpectedHelperMainLaunch,
  singleInstanceLockData,
} from "./desktopLaunchIntent";

type LaunchIntentMatrixRow = {
  label: string;
  env: NodeJS.ProcessEnv;
  argv: string[];
  execPath?: string;
  expected: ReturnType<typeof classifyProcessLaunch>;
  expectedMcpStdio: boolean;
  expectedUnexpectedHelper: boolean;
  expectedDesktopMain: boolean;
  expectedBackground: boolean;
  expectedLockData: ReturnType<typeof singleInstanceLockData>;
};

const LAUNCH_INTENT_MATRIX: readonly LaunchIntentMatrixRow[] = [
  {
    label: "macOS 打包版 Nomi Helper + mcpNodeLauncher.js（宿主剥离 env）→ mcp-stdio",
    env: {},
    argv: [
      "/Applications/Nomi.app/Contents/Frameworks/Nomi Helper.app/Contents/MacOS/Nomi Helper",
      "/Applications/Nomi.app/Contents/Resources/app.asar/dist-electron/capabilityCore/mcpNodeLauncher.js",
    ],
    execPath: "/Applications/Nomi.app/Contents/Frameworks/Nomi Helper.app/Contents/MacOS/Nomi Helper",
    expected: { kind: "mcp-stdio", reason: "script", scriptKind: "node-launcher" },
    expectedMcpStdio: true,
    expectedUnexpectedHelper: false,
    expectedDesktopMain: false,
    expectedBackground: false,
    expectedLockData: undefined,
  },
  {
    label: "Issue #1754 冷启：macOS Nomi Helper 无 env 且无 MCP 脚本参数 → unexpected-helper-main",
    env: {},
    argv: [
      "/Applications/Nomi.app/Contents/Frameworks/Nomi Helper.app/Contents/MacOS/Nomi Helper",
    ],
    execPath: "/Applications/Nomi.app/Contents/Frameworks/Nomi Helper.app/Contents/MacOS/Nomi Helper",
    expected: { kind: "unexpected-helper-main", reason: "helper-executable" },
    expectedMcpStdio: false,
    expectedUnexpectedHelper: true,
    expectedDesktopMain: false,
    expectedBackground: false,
    expectedLockData: undefined,
  },
  {
    label: "Issue #1754 变体：argv[0] 为相对简写但 execPath 为 Nomi Helper → unexpected-helper-main",
    env: {},
    argv: ["./helper"],
    execPath: "/Applications/Nomi.app/Contents/Frameworks/Nomi Helper.app/Contents/MacOS/Nomi Helper",
    expected: { kind: "unexpected-helper-main", reason: "helper-executable" },
    expectedMcpStdio: false,
    expectedUnexpectedHelper: true,
    expectedDesktopMain: false,
    expectedBackground: false,
    expectedLockData: undefined,
  },
  {
    label: "Issue #1754 变体：Nomi Preview Helper 冷启无 env/脚本 → unexpected-helper-main",
    env: {},
    argv: [
      "/Applications/Nomi Preview.app/Contents/Frameworks/Nomi Preview Helper.app/Contents/MacOS/Nomi Preview Helper",
    ],
    expected: { kind: "unexpected-helper-main", reason: "helper-executable" },
    expectedMcpStdio: false,
    expectedUnexpectedHelper: true,
    expectedDesktopMain: false,
    expectedBackground: false,
    expectedLockData: undefined,
  },
  {
    label: "Issue #1754 变体：Nomi Helper (GPU) 子 Helper 误入 main.js → unexpected-helper-main",
    env: {},
    argv: [
      "/Applications/Nomi.app/Contents/Frameworks/Nomi Helper (GPU).app/Contents/MacOS/Nomi Helper (GPU)",
    ],
    expected: { kind: "unexpected-helper-main", reason: "helper-executable" },
    expectedMcpStdio: false,
    expectedUnexpectedHelper: true,
    expectedDesktopMain: false,
    expectedBackground: false,
    expectedLockData: undefined,
  },
  {
    label: "Issue #1754 变体：Nomi Helper 带游离 NOMI_LAUNCH_BACKGROUND=1 仍绝不进桌面模式 → unexpected-helper-main",
    env: { NOMI_LAUNCH_BACKGROUND: "1" },
    argv: [
      "/Applications/Nomi.app/Contents/Frameworks/Nomi Helper.app/Contents/MacOS/Nomi Helper",
    ],
    expected: { kind: "unexpected-helper-main", reason: "helper-executable" },
    expectedMcpStdio: false,
    expectedUnexpectedHelper: true,
    expectedDesktopMain: false,
    expectedBackground: false,
    expectedLockData: undefined,
  },
  {
    label: "Windows 打包版 Nomi.exe + mcpNodeLauncher.js（宿主剥离 env）→ mcp-stdio",
    env: {},
    argv: [
      "C:\\Program Files\\Nomi\\Nomi.exe",
      "C:\\Program Files\\Nomi\\resources\\app.asar\\dist-electron\\capabilityCore\\mcpNodeLauncher.js",
    ],
    expected: { kind: "mcp-stdio", reason: "script", scriptKind: "node-launcher" },
    expectedMcpStdio: true,
    expectedUnexpectedHelper: false,
    expectedDesktopMain: false,
    expectedBackground: false,
    expectedLockData: undefined,
  },
  {
    label: "Claude Desktop 转发口 mcpHttpForwarder.js（宿主剥离 env）→ mcp-stdio(http-forwarder)",
    env: {},
    argv: [
      "/Applications/Nomi.app/Contents/Frameworks/Nomi Helper.app/Contents/MacOS/Nomi Helper",
      "/Applications/Nomi.app/Contents/Resources/app.asar/dist-electron/capabilityCore/mcpHttpForwarder.js",
    ],
    execPath: "/Applications/Nomi.app/Contents/Frameworks/Nomi Helper.app/Contents/MacOS/Nomi Helper",
    expected: { kind: "mcp-stdio", reason: "script", scriptKind: "http-forwarder" },
    expectedMcpStdio: true,
    expectedUnexpectedHelper: false,
    expectedDesktopMain: false,
    expectedBackground: false,
    expectedLockData: undefined,
  },
  {
    label: "显式 mcpServerEntry.js 脚本参数 → mcp-stdio(server-entry)",
    env: {},
    argv: ["/Applications/Nomi.app/Contents/MacOS/Nomi", "/app/dist-electron/mcpServerEntry.js"],
    expected: { kind: "mcp-stdio", reason: "script", scriptKind: "server-entry" },
    expectedMcpStdio: true,
    expectedUnexpectedHelper: false,
    expectedDesktopMain: false,
    expectedBackground: false,
    expectedLockData: undefined,
  },
  {
    label: "显式 --mcp-stdio 标志 → mcp-stdio(flag)",
    env: {},
    argv: ["/Applications/Nomi.app/Contents/MacOS/Nomi", MCP_STDIO_ARG],
    expected: { kind: "mcp-stdio", reason: "flag" },
    expectedMcpStdio: true,
    expectedUnexpectedHelper: false,
    expectedDesktopMain: false,
    expectedBackground: false,
    expectedLockData: undefined,
  },
  {
    label: "既有 NOMI_MCP_STDIO=1 环境变量（含 Nomi Helper）→ mcp-stdio(env)",
    env: { NOMI_MCP_STDIO: "1" },
    argv: ["/Applications/Nomi.app/Contents/Frameworks/Nomi Helper.app/Contents/MacOS/Nomi Helper"],
    execPath: "/Applications/Nomi.app/Contents/Frameworks/Nomi Helper.app/Contents/MacOS/Nomi Helper",
    expected: { kind: "mcp-stdio", reason: "env" },
    expectedMcpStdio: true,
    expectedUnexpectedHelper: false,
    expectedDesktopMain: false,
    expectedBackground: false,
    expectedLockData: undefined,
  },
  {
    label: "后台桌面冷启（NOMI_LAUNCH_BACKGROUND=1）→ background-desktop + lockData",
    env: { NOMI_LAUNCH_BACKGROUND: "1" },
    argv: ["/Applications/Nomi.app/Contents/MacOS/Nomi"],
    execPath: "/Applications/Nomi.app/Contents/MacOS/Nomi",
    expected: { kind: "background-desktop", reason: "env" },
    expectedMcpStdio: false,
    expectedUnexpectedHelper: false,
    expectedDesktopMain: true,
    expectedBackground: true,
    expectedLockData: { launchIntent: "background" },
  },
  {
    label: "后台桌面冷启（--nomi-background-launch）→ background-desktop + lockData",
    env: {},
    argv: ["/Applications/Nomi.app/Contents/MacOS/Nomi", BACKGROUND_LAUNCH_ARG],
    execPath: "/Applications/Nomi.app/Contents/MacOS/Nomi",
    expected: { kind: "background-desktop", reason: "flag" },
    expectedMcpStdio: false,
    expectedUnexpectedHelper: false,
    expectedDesktopMain: true,
    expectedBackground: true,
    expectedLockData: { launchIntent: "background" },
  },
  {
    label: "正对照：macOS 用户普通启动 Nomi.app → interactive-desktop（绝不误杀）",
    env: {},
    argv: ["/Applications/Nomi.app/Contents/MacOS/Nomi"],
    execPath: "/Applications/Nomi.app/Contents/MacOS/Nomi",
    expected: { kind: "interactive-desktop" },
    expectedMcpStdio: false,
    expectedUnexpectedHelper: false,
    expectedDesktopMain: true,
    expectedBackground: false,
    expectedLockData: undefined,
  },
  {
    label: "正对照：macOS 用户普通启动 Nomi Preview.app → interactive-desktop（绝不误杀）",
    env: {},
    argv: ["/Applications/Nomi Preview.app/Contents/MacOS/Nomi Preview"],
    execPath: "/Applications/Nomi Preview.app/Contents/MacOS/Nomi Preview",
    expected: { kind: "interactive-desktop" },
    expectedMcpStdio: false,
    expectedUnexpectedHelper: false,
    expectedDesktopMain: true,
    expectedBackground: false,
    expectedLockData: undefined,
  },
  {
    label: "正对照：开发态 Electron 二进制启动 → interactive-desktop（绝不误杀）",
    env: {},
    argv: ["/workspace/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron", "."],
    execPath: "/workspace/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron",
    expected: { kind: "interactive-desktop" },
    expectedMcpStdio: false,
    expectedUnexpectedHelper: false,
    expectedDesktopMain: true,
    expectedBackground: false,
    expectedLockData: undefined,
  },
  {
    label: "正对照：父目录含 Nomi Helper 字样但主程序是 Nomi → interactive-desktop（绝不误杀）",
    env: {},
    argv: ["/Users/creator/Nomi Helper/Nomi.app/Contents/MacOS/Nomi"],
    execPath: "/Users/creator/Nomi Helper/Nomi.app/Contents/MacOS/Nomi",
    expected: { kind: "interactive-desktop" },
    expectedMcpStdio: false,
    expectedUnexpectedHelper: false,
    expectedDesktopMain: true,
    expectedBackground: false,
    expectedLockData: undefined,
  },
  {
    label: "正对照：Windows 普通启动 Nomi.exe → interactive-desktop（绝不误杀）",
    env: {},
    argv: ["C:\\Program Files\\Nomi\\Nomi.exe"],
    execPath: "C:\\Program Files\\Nomi\\Nomi.exe",
    expected: { kind: "interactive-desktop" },
    expectedMcpStdio: false,
    expectedUnexpectedHelper: false,
    expectedDesktopMain: true,
    expectedBackground: false,
    expectedLockData: undefined,
  },
];

type SecondInstanceMatrixRow = {
  label: string;
  commandLine: string[];
  additionalData?: unknown;
  expected: ReturnType<typeof classifySecondInstance>;
};

const SECOND_INSTANCE_MATRIX: readonly SecondInstanceMatrixRow[] = [
  {
    label: "Nomi Helper + mcpNodeLauncher.js 禁止抢焦点",
    commandLine: [
      "/Applications/Nomi.app/Contents/Frameworks/Nomi Helper.app/Contents/MacOS/Nomi Helper",
      "/Applications/Nomi.app/Contents/Resources/app.asar/dist-electron/capabilityCore/mcpNodeLauncher.js",
    ],
    expected: { shouldRevealWindow: false, deepLink: null, reason: "mcp-launcher-script" },
  },
  {
    label: "Nomi Helper + mcpHttpForwarder.js 禁止抢焦点",
    commandLine: [
      "/Applications/Nomi.app/Contents/Frameworks/Nomi Helper.app/Contents/MacOS/Nomi Helper",
      "/Applications/Nomi.app/Contents/Resources/app.asar/dist-electron/capabilityCore/mcpHttpForwarder.js",
    ],
    expected: { shouldRevealWindow: false, deepLink: null, reason: "mcp-launcher-script" },
  },
  {
    label: "显式 --mcp-stdio 参数禁止抢焦点",
    commandLine: ["/Applications/Nomi.app/Contents/MacOS/Nomi", MCP_STDIO_ARG],
    expected: { shouldRevealWindow: false, deepLink: null, reason: "mcp-stdio-arg" },
  },
  {
    label: "后台冷启参数 --nomi-background-launch 禁止抢焦点",
    commandLine: ["/Applications/Nomi.app/Contents/MacOS/Nomi", BACKGROUND_LAUNCH_ARG],
    expected: { shouldRevealWindow: false, deepLink: null, reason: "background-arg" },
  },
  {
    label: "单实例锁 additionalData.launchIntent=background 禁止抢焦点",
    commandLine: ["/Applications/Nomi.app/Contents/MacOS/Nomi"],
    additionalData: { launchIntent: "background" },
    expected: { shouldRevealWindow: false, deepLink: null, reason: "background-additional-data" },
  },
  {
    label: "即使宿主剥离 env 与 args，直接拉起 Nomi Helper 也禁止抢焦点",
    commandLine: [
      "/Applications/Nomi.app/Contents/Frameworks/Nomi Helper.app/Contents/MacOS/Nomi Helper",
    ],
    expected: { shouldRevealWindow: false, deepLink: null, reason: "helper-executable" },
  },
  {
    label: "即使宿主剥离 env 与 args，直接拉起 Nomi Preview Helper 也禁止抢焦点",
    commandLine: [
      "/Applications/Nomi Preview.app/Contents/Frameworks/Nomi Preview Helper.app/Contents/MacOS/Nomi Preview Helper",
    ],
    expected: { shouldRevealWindow: false, deepLink: null, reason: "helper-executable" },
  },
  {
    label: "正对照：空 commandLine 再次打开应叫回主窗",
    commandLine: [],
    expected: { shouldRevealWindow: true, deepLink: null, reason: "interactive" },
  },
  {
    label: "正对照：macOS 用户再次打开 Nomi.app 应叫回主窗",
    commandLine: ["/Applications/Nomi.app/Contents/MacOS/Nomi"],
    expected: { shouldRevealWindow: true, deepLink: null, reason: "interactive" },
  },
  {
    label: "正对照：Windows 用户再次打开 Nomi.exe 应叫回主窗",
    commandLine: ["C:\\Program Files\\Nomi\\Nomi.exe", "--allow-file-access-from-files"],
    expected: { shouldRevealWindow: true, deepLink: null, reason: "interactive" },
  },
  {
    label: "正对照：点击 nomi:// 深链应叫回主窗并透传深链",
    commandLine: ["/Applications/Nomi.app/Contents/MacOS/Nomi", "nomi://project/p1"],
    expected: { shouldRevealWindow: true, deepLink: "nomi://project/p1", reason: "deep-link" },
  },
  {
    label: "正对照：点击 nomi://skill/<slug> 内容深链应叫回主窗并透传深链",
    commandLine: ["C:\\Program Files\\Nomi\\Nomi.exe", "nomi://skill/brand-promo"],
    expected: { shouldRevealWindow: true, deepLink: "nomi://skill/brand-promo", reason: "deep-link" },
  },
];

describe("desktopLaunchIntent · 启动模式分流矩阵（#1629 & #1754）", () => {
  it.each(LAUNCH_INTENT_MATRIX)(
    "$label",
    ({
      env,
      argv,
      execPath,
      expected,
      expectedMcpStdio,
      expectedUnexpectedHelper,
      expectedDesktopMain,
      expectedBackground,
      expectedLockData,
    }) => {
      const input = execPath ? { env, argv, execPath } : { env, argv };
      const mode = classifyProcessLaunch(input);
      expect(mode).toEqual(expected);
      expect(isMcpStdioLaunch(input)).toBe(expectedMcpStdio);
      expect(isUnexpectedHelperMainLaunch(input)).toBe(expectedUnexpectedHelper);
      expect(isDesktopMainLaunch(input)).toBe(expectedDesktopMain);
      expect(isBackgroundDesktopLaunch(input)).toBe(expectedBackground);
      expect(singleInstanceLockData(mode)).toEqual(expectedLockData);
    },
  );
});

describe("desktopLaunchIntent · second-instance 叫回判据矩阵（#1629 & #1754）", () => {
  it.each(SECOND_INSTANCE_MATRIX)("$label", ({ commandLine, additionalData, expected }) => {
    expect(classifySecondInstance(commandLine, additionalData)).toEqual(expected);
  });
});

describe("desktopLaunchIntent · findDeepLinkArg", () => {
  it("extracts the first nomi:// argument or returns null", () => {
    expect(findDeepLinkArg(["Nomi.exe", "--flag", "nomi://skill/brand-promo"])).toBe("nomi://skill/brand-promo");
    expect(findDeepLinkArg(["Nomi.exe", "https://nomiaqm.com/skills/brand-promo"])).toBeNull();
  });
});
