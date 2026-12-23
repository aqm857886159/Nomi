import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  ASSISTED_ONBOARDING_CLIENT_KEYS,
  ASSISTED_ONBOARDING_HOSTS,
  ASSISTED_ONBOARDING_SKILL_MARKDOWN,
  ASSISTED_ONBOARDING_SKILL_PATH,
  OTHER_ONE_CLICK_CLIENTS,
  buildAssistedOnboardingClipboard,
} from './aiAssistedOnboardingContent'
import { genericMcpSnippet } from './mcpGenericSnippet'
import { ASSISTANT_CLIENT_ORDER } from './assistantActivationState'
import { enOnboardingProviders, zhOnboardingProviders } from '../../i18n/locales/onboardingProviders'

const headings = { prompt: '任务提示词', skill: '技能文件', mcp: 'MCP 配置片段' }
const server = {
  command: '/opt/nomi/node', args: ['mcp.mjs'],
  env: { NOMI_MCP_STDIO: '1', NOMI_MCP_CLIENT: 'generic', NOMI_MCP_CLIENT_PROOF: 'generic-proof' },
}
const prompt = '帮我把 X 接进 Nomi。'

describe('AI-assisted onboarding clipboard', () => {
  // 技能包是唯一真相源：卡里预览的、复制出去的、装进宿主的，必须是同一个字节流。
  it('reads the skill body straight from the shipped skill package', () => {
    const onDisk = fs.readFileSync(path.join(process.cwd(), 'agent-skills/nomi-add-model/SKILL.md'), 'utf8').trim()
    expect(ASSISTED_ONBOARDING_SKILL_MARKDOWN).toBe(onDisk)
    expect(ASSISTED_ONBOARDING_SKILL_PATH).toBe('nomi-add-model/SKILL.md')
  })

  it('always ships the task prompt and the whole skill file', () => {
    for (const host of ASSISTED_ONBOARDING_HOSTS) {
      const text = buildAssistedOnboardingClipboard({ host, prompt, headings, server: null })
      expect(text, host).toContain(prompt)
      expect(text, host).toContain(ASSISTED_ONBOARDING_SKILL_MARKDOWN)
      expect(text, host).toContain(ASSISTED_ONBOARDING_SKILL_PATH)
    }
  })

  // 「MCP 配置片段只在选『其它』时带上」——那三家由 Nomi 一键写入，粘一份就是第二条路。
  it('only attaches the MCP snippet for the "other" host', () => {
    const snippet = genericMcpSnippet(server)!
    for (const host of ASSISTED_ONBOARDING_HOSTS) {
      const text = buildAssistedOnboardingClipboard({ host, prompt, headings, server })
      expect(text.includes(snippet), host).toBe(host === 'other')
      expect(text.includes(headings.mcp), host).toBe(host === 'other')
    }
  })

  it('omits an unsigned or selected host entry even in Other', () => {
    for (const env of [undefined, { ...server.env, NOMI_MCP_CLIENT: 'claude' }]) {
      const text = buildAssistedOnboardingClipboard({ host: 'other', prompt, headings, server: { ...server, env } })
      expect(text).not.toContain(headings.mcp)
      expect(text).not.toContain('generic-proof')
    }
  })

  it('includes the generic proof without a model API key', () => {
    const text = buildAssistedOnboardingClipboard({ host: 'other', prompt, headings, server })
    expect(text).toContain('generic-proof')
    expect(text).not.toMatch(/\bsk-[A-Za-z0-9]/)
    expect(text.toLowerCase()).not.toContain('apikey')
    expect(text.toLowerCase()).not.toContain('api_key')
  })

  /**
   * 复制出去的那一份里有两段密钥纪律：**任务提示词**（i18n，zh/en 各一份）与 **SKILL.md**。
   * 它们会被同一个助手同时读到，所以只要说的不是一回事，助手就得自己挑一条——而它挑哪条
   * 不报错、也没人看得见。2026-09-21 就出过这个：SKILL.md 按拍板写了「用户主动交给你时可以
   * 用 set_key 代填」，提示词却还写着「不要写进任何参数」，等于当场把那条路作废。
   *
   * 这条断言判的是**相抵**，不是措辞：提示词必须说出那个例外，且不许再出现那句绝对禁止。
   */
  it('the task prompt and the skill file agree on who may type the key', () => {
    expect(ASSISTED_ONBOARDING_SKILL_MARKDOWN).toContain('set_key')

    const contradictions: string[] = [
      ['zh', zhOnboardingProviders.assistedOnboarding.promptBody, '除非我主动把密钥交给你', '不要写进任何参数'],
      ['en', enOnboardingProviders.assistedOnboarding.promptBody, 'Only if I hand you the key myself', 'never put it in an argument'],
    ].flatMap(([locale, body, exception, absoluteBan]) => [
      ...(body.includes(exception) ? [] : [`${locale}: 提示词没说出「用户主动交给你时可以代填」这个例外`]),
      ...(body.includes(absoluteBan) ? [`${locale}: 提示词仍写着绝对禁止（「${absoluteBan}」），与 SKILL.md 的 set_key 那条相抵`] : []),
    ])
    expect(contradictions).toEqual([])
  })

  // 「其它」那一行点名的宿主必须从真实客户端表 derive——手列一份，加一个客户端就漏一个。
  it('derives the remaining one-click hosts from the real client table', () => {
    const shown = Object.values(ASSISTED_ONBOARDING_CLIENT_KEYS)
    expect([...OTHER_ONE_CLICK_CLIENTS].sort()).toEqual(ASSISTANT_CLIENT_ORDER.filter((key) => !shown.includes(key)).slice().sort())
    expect(OTHER_ONE_CLICK_CLIENTS.length).toBeGreaterThan(0)
  })
})
