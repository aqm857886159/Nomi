import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { buildStaticAgentSystemPrompt } from '../../src/workbench/generationCanvas/agent/canvasSystemPrompt';
import { setDesktopLocale } from '../desktopLocale';
import { buildAgentSystemPrompt } from '../harness/context/agentContext';
import { laneToolModelDescription } from '../shared/agentLane/laneToolContract';
import { SELECTED_SKILL_FRAMING, SKILL_TOOL_AUTHORITY_SECTION } from '../shared/agentLane/skillPromptPlacement';
import { createLaneApprovalGate } from './laneApprovalGate';
import { renderLaneAuthoritySection } from './laneHostRecovery.mts';
import { createLaneNativeAssembly } from './laneNativeAssembly.mts';
import { composeLaneSystemPrompt } from './lanePromptSections';
import type { OpenLaneOptions } from './laneRuntimePort';
import { LANE_DEFERRED_TOOL_CATALOG, LANE_MODEL_TOOL_CATALOG } from './laneToolCatalog';
import { toModelVisibleSchema } from './laneToolSchema.mts';

// 每次请求都带着的那些字：一件事只说一次。
//
// 2026-12-27 量过一次：系统提示里约四分之一是第二遍——工具第一句抄成菜单、用法另列成一段、
// 「撤得回」和「以工具结果为准」在身份、页面段、收尾、逐工具清单里各说一遍，还说出了三处互相打架。
// 菜单和用法那两段已经拿不到工具、拼不出来了；这里守的是手写的那几层：谁再把别处已有的一句抄过来，当场红。

const projectDir = mkdtempSync(path.join(tmpdir(), 'nomi-prompt-once-'));
afterEach(() => setDesktopLocale('zh-CN'));
afterAll(() => rmSync(projectDir, { recursive: true, force: true }));

/** 太短的碎句（「导出 MP4」这类）重复不算抄，所以有个下限。 */
const isSentence = (text: string) => /[一-鿿]/.test(text) ? [...text].length >= 12 : text.length >= 40;
const sentencesOf = (text: string) => text
  .split(/(?<=[。！？；])|(?<=[.!?;])\s+|\n+/)
  .map((part) => part.replace(/^[\s\-*]+/, '').trim())
  .filter(isSentence);

function describedIn(node: unknown): string[] {
  if (!node || typeof node !== 'object') return [];
  return Object.entries(node).flatMap(([key, value]) => key === 'description' && typeof value === 'string' ? [value] : describedIn(value));
}

type DescribedTool = { readonly name: string; readonly description: string; readonly parameters: unknown };

/** 说了第二遍的句子：系统提示各段之间一次，系统提示与工具表之间一次。工具与工具之间不算——每个工具要自己说得清。 */
function saidTwice(system: readonly string[], tools: readonly DescribedTool[]): string[] {
  const seen = new Set<string>();
  const again: string[] = [];
  for (const sentence of system.flatMap(sentencesOf)) {
    if (seen.has(sentence)) again.push(`系统提示：${sentence}`);
    seen.add(sentence);
  }
  for (const tool of tools) {
    for (const sentence of [tool.description, ...describedIn(tool.parameters)].flatMap(sentencesOf)) {
      if (seen.has(sentence)) again.push(`${tool.name}：${sentence}`);
    }
  }
  return again;
}

const settingsSections = (tools: readonly DescribedTool[]) => (['request', 'direct'] as const).map((mode) => {
  const specs = [...LANE_MODEL_TOOL_CATALOG, ...LANE_DEFERRED_TOOL_CATALOG];
  return renderLaneAuthoritySection(
    createLaneApprovalGate({ specs, hasUserInterface: true, spendPolicy: () => ({ mode }) }),
    tools as unknown as Parameters<typeof renderLaneAuthoritySection>[1],
    { tools: specs } as unknown as OpenLaneOptions,
  );
});

async function residentTools(): Promise<DescribedTool[]> {
  const native = await createLaneNativeAssembly({
    projectDir, bashTimeoutMs: 5_000,
    sandbox: { active: false, operations: { exec: async () => ({ exitCode: 0 }) }, close: async () => undefined },
  });
  return [
    ...[...LANE_MODEL_TOOL_CATALOG, ...LANE_DEFERRED_TOOL_CATALOG].map((spec) => ({
      name: spec.name, description: laneToolModelDescription(spec), parameters: toModelVisibleSchema(spec.schema, { toolName: spec.name }),
    })),
    ...native.tools,
  ];
}

describe('每次请求都带着的字，一件事只说一次', () => {
  it.each(['zh-CN', 'en'] as const)('%s：系统提示各段之间、系统提示与工具表之间，没有同一句话', async (locale) => {
    setDesktopLocale(locale);
    const tools = await residentTools();
    for (const surface of ['generation', 'timeline'] as const) {
      for (const settings of settingsSections(tools)) {
        const system = [
          composeLaneSystemPrompt(buildAgentSystemPrompt(), ''), buildStaticAgentSystemPrompt('agent', surface),
          SELECTED_SKILL_FRAMING, SKILL_TOOL_AUTHORITY_SECTION, settings,
        ];
        expect(saidTwice(system, tools), surface).toEqual([]);
        // 阳性对照：旧做法（把工具说明抄成菜单、把身份里的话在页面段再说一遍）这把尺子认得出来。
        expect(saidTwice([...system, tools.find((tool) => tool.name === 'add_shots')!.description], tools)).not.toEqual([]);
        expect(saidTwice([...system, buildAgentSystemPrompt().split('\n').at(-1)!], tools)).not.toEqual([]);
      }
    }
  });

  it('设置那一段两档各说各的，都只有标题加一行', async () => {
    const [request, direct] = settingsSections(await residentTools());
    expect(request).not.toBe(direct);
    for (const section of [request!, direct!]) expect(section.split('\n')).toHaveLength(2);
  });
});
