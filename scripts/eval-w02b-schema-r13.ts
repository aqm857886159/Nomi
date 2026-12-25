import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { laneToolTextOf } from '../electron/shared/agentLane/laneContracts.ts';
import type { NomiModelConfig } from '../electron/shared/agentLane/laneModelConfig.ts';
import type { LaneToolDescriptor, LaneToolOutcome } from '../electron/agentLane/laneRuntimePort.ts';
import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs';

type TierKind = 'mock' | 'single' | 'batch';
type MockReply =
  | { type: 'tool'; calls: Array<{ id: string; name: string; arguments: Record<string, unknown> }> }
  | { type: 'text'; text: string };

interface ScenarioSpec {
  readonly id: string;
  readonly expectedTool: 'edit_timeline' | 'write_script';
  readonly expectedAction?: string;
  readonly userPrompt: string;
  readonly mockCalls: readonly MockReply[];
}

const SCRIPT_REL_PATH = 'scripts/eval-w02b-schema-r13.ts';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_EVIDENCE_DIR = path.join(REPO_ROOT, 'docs/evidence/2026-12-18-w0-2b-schema-r13');

const SINGLE_SCENARIOS: readonly ScenarioSpec[] = [
  {
    id: 'single-edit-timeline-move',
    expectedTool: 'edit_timeline',
    expectedAction: 'move',
    userPrompt: '已知当前时间轴 baseRevision="rev-1"，请立即调用 edit_timeline 把 clipId="clip-a" 移动到 startFrame=60，summary 写"移动片段 clip-a 到第 60 帧"。不要先问我，直接调用。',
    mockCalls: [
      {
        type: 'tool',
        calls: [{ id: 'm-1', name: 'edit_timeline', arguments: { baseRevision: 'rev-1', summary: '移动片段 clip-a 到第 60 帧', operations: [{ kind: 'move', clipId: 'clip-a', startFrame: 60 }] } }],
      },
      { type: 'text', text: '已移动 clip-a 到第 60 帧。' },
    ],
  },
];

const BATCH_SCENARIOS: readonly ScenarioSpec[] = [
  SINGLE_SCENARIOS[0]!,
  {
    id: 'batch-timeline-transition-set',
    expectedTool: 'edit_timeline',
    expectedAction: 'transition:set',
    userPrompt: '已知当前时间轴 baseRevision="rev-1"，请立即调用 edit_timeline 在 fromClipId="clip-a" 到 toClipId="clip-b" 之间设置 dissolve 转场，durationFrames=15，summary 写"添加叠化转场"。不要先问我，直接调用。',
    mockCalls: [
      {
        type: 'tool',
        calls: [{ id: 'm-2', name: 'edit_timeline', arguments: { baseRevision: 'rev-1', summary: '添加叠化转场', operations: [{ kind: 'transition', action: 'set', fromClipId: 'clip-a', toClipId: 'clip-b', type: 'dissolve', durationFrames: 15 }] } }],
      },
      { type: 'text', text: '已设置 dissolve 转场。' },
    ],
  },
  {
    id: 'batch-timeline-transition-remove',
    expectedTool: 'edit_timeline',
    expectedAction: 'transition:remove',
    userPrompt: '已知当前时间轴 baseRevision="rev-1"，请立即调用 edit_timeline 移除 fromClipId="clip-a" 到 toClipId="clip-b" 之间的转场（action="remove"），summary 写"移除转场"。注意移除分支不要传 type 或 durationFrames，直接调用。',
    mockCalls: [
      {
        type: 'tool',
        calls: [{ id: 'm-3', name: 'edit_timeline', arguments: { baseRevision: 'rev-1', summary: '移除转场', operations: [{ kind: 'transition', action: 'remove', fromClipId: 'clip-a', toClipId: 'clip-b' }] } }],
      },
      { type: 'text', text: '已移除 clip-a 与 clip-b 之间的转场。' },
    ],
  },
  {
    id: 'batch-timeline-text-edit',
    expectedTool: 'edit_timeline',
    expectedAction: 'text:edit',
    userPrompt: '已知当前时间轴 baseRevision="rev-1"，请立即调用 edit_timeline 把 clipId="caption-1" 的字幕正文改成"雨夜码头"（kind="text", action="edit"），summary 写"修改字幕正文"。不要传布局字段，直接调用。',
    mockCalls: [
      {
        type: 'tool',
        calls: [{ id: 'm-4', name: 'edit_timeline', arguments: { baseRevision: 'rev-1', summary: '修改字幕正文', operations: [{ kind: 'text', action: 'edit', clipId: 'caption-1', text: '雨夜码头' }] } }],
      },
      { type: 'text', text: '已更新字幕正文。' },
    ],
  },
  {
    id: 'batch-timeline-remove-clip',
    expectedTool: 'edit_timeline',
    expectedAction: 'remove',
    userPrompt: '已知当前时间轴 baseRevision="rev-1"，请立即调用 edit_timeline 从时间轴移除 clipId="clip-b"（kind="remove"），summary 写"移除片段 clip-b"。直接调用。',
    mockCalls: [
      {
        type: 'tool',
        calls: [{ id: 'm-5', name: 'edit_timeline', arguments: { baseRevision: 'rev-1', summary: '移除片段 clip-b', operations: [{ kind: 'remove', clipId: 'clip-b' }] } }],
      },
      { type: 'text', text: '已移除片段 clip-b。' },
    ],
  },
  {
    id: 'batch-write-script-append',
    expectedTool: 'write_script',
    userPrompt: '请立即调用 write_script 在剧本末尾（where="end"）追加一行正文："第一场：清晨码头。" 不要询问，直接执行。',
    mockCalls: [
      {
        type: 'tool',
        calls: [{ id: 'm-6', name: 'write_script', arguments: { where: 'end', content: '第一场：清晨码头。' } }],
      },
      { type: 'text', text: '已追加剧本正文。' },
    ],
  },
];

const MOCK_SCENARIOS: readonly ScenarioSpec[] = [
  BATCH_SCENARIOS[0]!,
  BATCH_SCENARIOS[1]!,
  BATCH_SCENARIOS[3]!,
  BATCH_SCENARIOS[5]!,
];

interface EsmDeps {
  openLane: typeof import('../electron/agentLane/laneHost.mjs').openLane;
  modelFacingToolSpecs: typeof import('../electron/shared/agentCapabilities/modelFacingToolRegistry.ts').modelFacingToolSpecs;
  createHttpFixture: typeof import('../tests/agent-runtime/httpFixture.mjs').createHttpFixture;
}

async function loadEsmDeps(): Promise<EsmDeps> {
  const [{ openLane }, { modelFacingToolSpecs }, { createHttpFixture }] = await Promise.all([
    import('../electron/agentLane/laneHost.mjs'),
    import('../electron/shared/agentCapabilities/modelFacingToolRegistry.ts'),
    import('../tests/agent-runtime/httpFixture.mjs'),
  ]);
  return { openLane, modelFacingToolSpecs, createHttpFixture };
}

function flagValue(argv: readonly string[], name: string): string | undefined {
  const eq = argv.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(`--${name}=`.length);
  const idx = argv.indexOf(`--${name}`);
  return idx >= 0 ? argv[idx + 1] : undefined;
}

function buildArgs(): { tier: TierKind; scenarioId?: string; outPath?: string } {
  const argv = process.argv.slice(2);
  const tierFlag = flagValue(argv, 'tier');
  const tier: TierKind = argv.includes('--mock')
    ? 'mock'
    : tierFlag === 'batch'
      ? 'batch'
      : 'single';
  return {
    tier,
    scenarioId: flagValue(argv, 'scenario'),
    outPath: flagValue(argv, 'out'),
  };
}

function redact(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const s of secrets) {
    if (s && s.length >= 6) out = out.split(s).join('[REDACTED]');
  }
  return out.replace(/sk-[A-Za-z0-9_-]{12,}/g, '[REDACTED]');
}

function buildScenarioTools(
  modelFacingToolSpecs: EsmDeps['modelFacingToolSpecs'],
  executed: Array<{ name: string; args: unknown }>,
): LaneToolDescriptor[] {
  const wanted = new Set(['read_timeline', 'edit_timeline', 'stage_shot', 'write_script', 'check_job']);
  const built = modelFacingToolSpecs('internal').filter((s) => wanted.has(s.name)).map((spec) => ({
    ...spec,
    execute: async (args: unknown): Promise<LaneToolOutcome> => {
      executed.push({ name: spec.name, args });
      return { ok: true, text: JSON.stringify({ applied: true, tool: spec.name }) };
    },
  }));
  if (built.length !== wanted.size) {
    throw new Error(`Expected ${wanted.size} tools, got ${built.length}`);
  }
  return built;
}

async function runOneScenario(
  deps: EsmDeps,
  spec: ScenarioSpec,
  tier: TierKind,
  liveModelConfig: NomiModelConfig | undefined,
  secrets: readonly string[],
) {
  const projectDir = makeTempDir(`nomi-w02b-r13-${spec.id}-`);
  let httpClose: (() => Promise<void>) | undefined;
  const executed: Array<{ name: string; args: unknown }> = [];
  const outboundSchemaFeatures: Array<{
    status: number;
    hasEditTimelineDefs: boolean;
    hasStageShotDefs: boolean;
    hasEditTimelinePattern: boolean;
    hasAnyOf: boolean;
  }> = [];

  try {
    let modelConfig: NomiModelConfig;
    if (tier === 'mock') {
      const http = await deps.createHttpFixture([...spec.mockCalls]);
      httpClose = http.close;
      modelConfig = {
        kind: 'openai-compatible',
        providerId: 'fixture',
        modelId: 'fixture-model',
        baseURL: http.baseURL,
        authType: 'api-key',
        apiKey: 'fixture-key',
      };
    } else {
      if (!liveModelConfig) throw new Error('Missing liveModelConfig');
      modelConfig = liveModelConfig;
    }

    let requestCount = 0;
    const meteredFetch: typeof globalThis.fetch = async (input, init) => {
      requestCount += 1;
      if (requestCount > 4) {
        throw new Error(`Exceeded hard cap of 4 HTTP requests in ${spec.id}`);
      }
      const req = new Request(input, init);
      let ed: Record<string, unknown> | undefined;
      let st: Record<string, unknown> | undefined;
      try {
        const body = JSON.parse(await req.clone().text()) as { tools?: Array<{ function?: { name?: string; parameters?: Record<string, unknown> } }> };
        const funcs = (body.tools ?? []).map((t) => t.function);
        ed = funcs.find((f) => f?.name === 'edit_timeline')?.parameters;
        st = funcs.find((f) => f?.name === 'stage_shot')?.parameters;
      } catch {
        ed = undefined;
        st = undefined;
      }
      const res = await globalThis.fetch(input, init);
      if (ed && st) {
        outboundSchemaFeatures.push({
          status: res.status,
          hasEditTimelineDefs: Boolean(ed.$defs),
          hasStageShotDefs: Boolean(st.$defs),
          hasEditTimelinePattern: JSON.stringify(ed).includes('"pattern"'),
          hasAnyOf: JSON.stringify(ed).includes('"anyOf"'),
        });
      }
      return res;
    };

    const lane = await deps.openLane({
      projectDir,
      model: modelConfig,
      systemPrompt: '你是 Nomi AI 创作助手。直接按照用户指令精确调用工具，不要多问。',
      tools: buildScenarioTools(deps.modelFacingToolSpecs, executed),
      approval: {
        hasUserInterface: false,
        spendPolicy: () => ({ mode: 'direct' }),
      },
      fetch: meteredFetch,
    });

    try {
      const donePromise = new Promise<ReturnType<typeof lane.projection>>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timeout in ${spec.id}`)), 60_000);
        const check = (p: ReturnType<typeof lane.projection>) => {
          if (!p.running && p.parts.some((x) => x.kind === 'assistant-text' || x.kind === 'error')) {
            clearTimeout(timer);
            resolve(p);
            return true;
          }
          return false;
        };
        const stop = lane.subscribe((p) => { if (check(p)) stop(); });
      });

      await lane.execute({ kind: 'prompt', text: spec.userPrompt });
      const proj = await donePromise;
      const toolCalls = proj.parts.filter((p): p is Extract<typeof p, { kind: 'tool' }> => p.kind === 'tool');
      const schemaFailures = toolCalls.filter((r) => r.toolCall.status === 'failed' && /Validation failed/i.test(laneToolTextOf(r.toolCall)));
      const errorParts = proj.parts
        .filter((p): p is Extract<typeof p, { kind: 'error' }> => p.kind === 'error')
        .map((e) => redact(e.text, secrets));

      const firstCall = toolCalls[0];
      const firstCallTool = firstCall ? (firstCall.toolCall.name ?? firstCall.toolCall.title) : undefined;
      const toolWriteCorrect =
        firstCallTool === spec.expectedTool
        && executed.length >= 1
        && schemaFailures.length === 0;
      const turnSucceeded = errorParts.length === 0 && toolWriteCorrect;

      return {
        id: spec.id,
        expectedTool: spec.expectedTool,
        expectedAction: spec.expectedAction,
        requestCount,
        firstCallTool,
        firstCallArgs: firstCall?.toolCall.rawInput,
        executedCount: executed.length,
        schemaFailureCount: schemaFailures.length,
        toolWriteCorrect,
        turnSucceeded,
        errorParts,
        outboundSchemaFeatures,
      };
    } finally {
      await lane.close();
    }
  } finally {
    await httpClose?.().catch(() => undefined);
    cleanupTestTemp(projectDir);
  }
}

async function main() {
  const { tier, scenarioId, outPath } = buildArgs();
  const key = process.env.APIMART_API_KEY?.trim() ?? '';
  const altKey = process.env.APIMART_API_KEY_ALT?.trim() ?? '';
  const rawBase = process.env.APIMART_BASE_URL?.trim() || 'https://api.apimart.ai';
  const baseURL = rawBase.replace(/\/+$/, '').endsWith('/v1')
    ? rawBase.replace(/\/+$/, '')
    : `${rawBase.replace(/\/+$/, '')}/v1`;
  const secrets = [key, altKey].filter(Boolean);

  let liveModelConfig: NomiModelConfig | undefined;
  if (tier !== 'mock') {
    if (!key) throw new Error('APIMART_API_KEY not set in environment');
    liveModelConfig = {
      kind: 'openai-compatible',
      providerId: 'apimart',
      modelId: process.env.NOMI_R13_MODEL || 'deepseek-v4-pro',
      baseURL,
      authType: 'api-key',
      apiKey: key,
      maxOutputTokens: 4096,
    };
  }

  const baseScenarios = tier === 'mock' ? MOCK_SCENARIOS : tier === 'single' ? SINGLE_SCENARIOS : BATCH_SCENARIOS;
  const scenarios = scenarioId ? [...SINGLE_SCENARIOS, ...BATCH_SCENARIOS].filter((s) => s.id === scenarioId) : baseScenarios;
  if (scenarios.length === 0) throw new Error(`No scenario matched ${scenarioId}`);

  const deps = await loadEsmDeps();
  const results = [];
  for (let i = 0; i < scenarios.length; i += 1) {
    if (i > 0 && tier !== 'mock') {
      await new Promise((r) => setTimeout(r, 1000));
    }
    const s = scenarios[i]!;
    const r = await runOneScenario(deps, s, tier, liveModelConfig, secrets);
    results.push(r);
    if (tier === 'single' && !scenarioId && (!r.toolWriteCorrect || !r.turnSucceeded)) {
      break;
    }
  }

  const totalScenarios = results.length;
  const writeCorrectCount = results.filter((r) => r.toolWriteCorrect).length;
  const turnSuccessCount = results.filter((r) => r.turnSucceeded).length;
  const totalRequests = results.reduce((sum, r) => sum + r.requestCount, 0);

  const summary = {
    script: SCRIPT_REL_PATH,
    mode: tier === 'mock' ? 'mock-format-check' : 'real-model',
    countsAsR13RealModel: tier !== 'mock',
    tier,
    providerId: tier === 'mock' ? 'fixture' : 'apimart',
    modelId: tier === 'mock' ? 'fixture-model' : liveModelConfig?.modelId,
    recordedAt: new Date().toISOString(),
    totalScenarios,
    totalRequests,
    toolWriteCorrect: `${writeCorrectCount}/${totalScenarios}`,
    toolWriteCorrectRate: totalScenarios ? Number(((writeCorrectCount / totalScenarios) * 100).toFixed(1)) : 0,
    turnSuccess: `${turnSuccessCount}/${totalScenarios}`,
    turnSuccessRate: totalScenarios ? Number(((turnSuccessCount / totalScenarios) * 100).toFixed(1)) : 0,
    results,
  };

  const defaultName = scenarioId ? `eval-${scenarioId}.json` : `eval-${tier}.json`;
  const targetFile = outPath ? path.resolve(REPO_ROOT, outPath) : path.join(DEFAULT_EVIDENCE_DIR, defaultName);
  await fs.mkdir(path.dirname(targetFile), { recursive: true });
  const jsonText = redact(JSON.stringify(summary, null, 2), secrets);
  for (const secret of secrets) {
    if (secret && jsonText.includes(secret)) throw new Error('Secret leakage detected!');
  }
  if (/sk-[A-Za-z0-9_-]{12,}/.test(jsonText)) {
    throw new Error('Pattern sk- secret leakage detected!');
  }
  await fs.writeFile(targetFile, `${jsonText}\n`, 'utf8');
  console.log(jsonText);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
