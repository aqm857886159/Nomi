// 外部 AI 助手 / MCP / 本机引擎的官方品牌徽标唯一对照表（Tier A 真实外部实体）。
//
// 镜像 `src/config/modelFamilyIcons.ts`：直接从 `@lobehub/icons-static-svg` 静态导入真实官方 SVG，
// 仅打包实际用到的图标。单色图标标 `monochrome: true`，在暗色模式下自动反相保对比度。
// 禁止用 Tabler 通用符号（如 IconRobot / IconTerminal2 / IconCursorText）顶替外部品牌。
import antigravityColor from '@lobehub/icons-static-svg/icons/antigravity-color.svg'
import claudeColor from '@lobehub/icons-static-svg/icons/claude-color.svg'
import claudecodeColor from '@lobehub/icons-static-svg/icons/claudecode-color.svg'
import codexColor from '@lobehub/icons-static-svg/icons/codex-color.svg'
import cursorMono from '@lobehub/icons-static-svg/icons/cursor.svg'
import geminiColor from '@lobehub/icons-static-svg/icons/gemini-color.svg'
import githubCopilotMono from '@lobehub/icons-static-svg/icons/githubcopilot.svg'
import kimiColor from '@lobehub/icons-static-svg/icons/kimi-color.svg'
import lmstudioMono from '@lobehub/icons-static-svg/icons/lmstudio.svg'
import mcpMono from '@lobehub/icons-static-svg/icons/mcp.svg'
import ollamaMono from '@lobehub/icons-static-svg/icons/ollama.svg'
import opencodeMono from '@lobehub/icons-static-svg/icons/opencode.svg'
import qwenColor from '@lobehub/icons-static-svg/icons/qwen-color.svg'
import workbuddyColor from '@lobehub/icons-static-svg/icons/workbuddy-color.svg'
import type { BuiltinMcpClient } from '../../electron/shared/mcpClientRegistry'

// 外部 MCP 客户端键直接派生自唯一注册表 `BuiltinMcpClient`，编译期锁死不漏键、不写错大小写
//（曾手写 `claudeDesktop` 与注册表 `'claude-desktop'` 漂移，导致 Claude Desktop 静默退回通用 MCP 图标）。
export type AssistantBrandKey =
  | Exclude<BuiltinMcpClient, 'nomi-acp'>
  | 'claude-agent'
  | 'gemini'
  | 'opencode'
  | 'kimi'
  | 'copilot'
  | 'qwen'
  | 'cursor-agent'
  | 'mcp'
  | 'ollama'
  | 'lmstudio'
  | 'antigravity'

export type AssistantBrandIconSpec = {
  readonly src: string
  /** 单色 SVG（fill="currentColor" 作 <img> 时为纯黑），暗色模式下需要反相为亮色。 */
  readonly monochrome: boolean
}

export const ASSISTANT_BRAND_ICONS: Readonly<Record<AssistantBrandKey, AssistantBrandIconSpec>> = {
  claude: { src: claudecodeColor, monochrome: false },
  'claude-agent': { src: claudeColor, monochrome: false },
  'claude-desktop': { src: claudeColor, monochrome: false },
  codex: { src: codexColor, monochrome: false },
  cursor: { src: cursorMono, monochrome: true },
  'cursor-agent': { src: cursorMono, monochrome: true },
  gemini: { src: geminiColor, monochrome: false },
  opencode: { src: opencodeMono, monochrome: true },
  kimi: { src: kimiColor, monochrome: false },
  copilot: { src: githubCopilotMono, monochrome: true },
  qwen: { src: qwenColor, monochrome: false },
  workbuddy: { src: workbuddyColor, monochrome: false },
  mcp: { src: mcpMono, monochrome: true },
  ollama: { src: ollamaMono, monochrome: true },
  lmstudio: { src: lmstudioMono, monochrome: true },
  antigravity: { src: antigravityColor, monochrome: false },
}

export function getAssistantBrandIcon(key: string): AssistantBrandIconSpec {
  if (key in ASSISTANT_BRAND_ICONS) {
    return ASSISTANT_BRAND_ICONS[key as AssistantBrandKey]
  }
  return ASSISTANT_BRAND_ICONS.mcp
}
