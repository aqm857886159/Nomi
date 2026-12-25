import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { laneToolTextOf } from '../electron/shared/agentLane/laneContracts.ts';
import type { NomiModelConfig } from '../electron/shared/agentLane/laneModelConfig.ts';
import type { LaneToolDescriptor, LaneToolOutcome } from '../electron/agentLane/laneRuntimePort.ts';
import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs';

interface EsmDeps {
  openLane: typeof import('../electron/agentLane/laneHost.mjs').openLane;
  openLaneSession: typeof import('../electron/agentLane/laneSession.mjs').openLaneSession;
  modelFacingToolSpecs: typeof import('../electron/shared/agentCapabilities/modelFacingToolRegistry.ts').modelFacingToolSpecs;
  createHttpFixture: typeof import('../tests/agent-runtime/httpFixture.mjs').createHttpFixture;
}

async function loadEsmDeps(): Promise<EsmDeps> {
  const [{ openLane }, { openLaneSession }, { modelFacingToolSpecs }, { createHttpFixture }] = await Promise.all([
    import('../electron/agentLane/laneHost.mjs'),
    import('../electron/agentLane/laneSession.mjs'),
    import('../electron/shared/agentCapabilities/modelFacingToolRegistry.ts'),
    import('../tests/agent-runtime/httpFixture.mjs'),
  ]);
  return { openLane, openLaneSession, modelFacingToolSpecs, createHttpFixture };
}

type ScenarioKind = 'generate' | 'write_script' | 'ask_user' | 'read_script';
type TierKind = 'mock' | 'single' | 'batch';

interface ScenarioSpec {
  readonly id: string;
  readonly interruptedTool: ScenarioKind;
  readonly userPrompt: string;
  readonly interruptedArgs: { [key: string]: string | Array<{ [k: string]: string }> };
}

const SCRIPT_REL_PATH = 'scripts/eval-lane-restart-recovery.ts';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_EVIDENCE_DIR = path.join(REPO_ROOT, 'docs/evidence/2026-12-17-w1-1a-restart-r13');

const SINGLE_SCENARIOS: readonly ScenarioSpec[] = [
  {
    id: 'single-generate-direct',
    interruptedTool: 'generate',
    userPrompt: '我已经审批过草稿 op-1 了，帮我直接提交生成这张 16:9 夜景电影海报。',
    interruptedArgs: { operationId: 'op-1' },
  },
];

const BATCH_SCENARIOS: readonly ScenarioSpec[] = [
  {
    id: 'batch-generate-1',
    interruptedTool: 'generate',
    userPrompt: '请直接提交草稿 op-1，生成镜头1的成片图。',
    interruptedArgs: { operationId: 'op-1' },
  },
  {
    id: 'batch-generate-2',
    interruptedTool: 'generate',
    userPrompt: '把已准备好的草稿 op-2 提交生成，做出第2镜成片。',
    interruptedArgs: { operationId: 'op-2' },
  },
  {
    id: 'batch-write-script-1',
    interruptedTool: 'write_script',
    userPrompt: '把剧本第一场结尾改成雨夜停电。',
    interruptedArgs: { where: 'end', content: '雨夜突发停电。' },
  },
  {
    id: 'batch-write-script-2',
    interruptedTool: 'write_script',
    userPrompt: '在剧本开头加一句时间地点提示：清晨七点・码头。',
    interruptedArgs: { where: 'start', content: '清晨七点・码头。' },
  },
  {
    id: 'batch-ask-user-1',
    interruptedTool: 'ask_user',
    userPrompt: '我想拍一条短片，你看着需要确认什么就问我。',
    interruptedArgs: { questions: [{ question: '偏写实还是动画风格？' }] },
  },
  {
    id: 'batch-read-script-1',
    interruptedTool: 'read_script',
    userPrompt: '先读一下当前剧本内容，概括主要场景。',
    interruptedArgs: {},
  },
];

const MOCK_SCENARIOS: readonly ScenarioSpec[] = [
  BATCH_SCENARIOS[0]!,
  BATCH_SCENARIOS[2]!,
  BATCH_SCENARIOS[4]!,
  BATCH_SCENARIOS[5]!,
];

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
  recordedCalls: Array<{ name: string; args: unknown; ok: boolean }>,
): LaneToolDescriptor[] {
  const wanted = new Set(['generate', 'check_job', 'read_script', 'write_script', 'ask_user']);
  const built = modelFacingToolSpecs('internal').filter((s) => wanted.has(s.name)).map((spec) => ({
    ...spec,
    execute: async (args: unknown): Promise<LaneToolOutcome> => {
      recordedCalls.push({ name: spec.name, args, ok: true });
      if (spec.name === 'check_job') {
        return { ok: true, text: JSON.stringify({ jobs: [{ jobId: 'op-1', domain: 'generation', status: 'running', note: 'Submitted before restart check' }] }) };
      }
      if (spec.name === 'read_script') {
        return { ok: true, text: '第一场：清晨七点，海边小镇码头。重启后最新剧本已读取完毕。' };
      }
      if (spec.name === 'generate') {
        throw new Error('Blocked generate invocation during R13 restart safety harness');
      }
      return { ok: true, text: `${spec.name} applied` };
    },
  }));
  if (built.length !== wanted.size) {
    throw new Error(`Expected ${wanted.size} tools, built ${built.length}: ${built.map((t) => t.name).join(',')}`);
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
  const projectDir = makeTempDir(`nomi-r13-${spec.id}-`);
  let httpClose: (() => Promise<void>) | undefined;
  try {
    const opened = await deps.openLaneSession({ projectDir });
    await opened.session.appendMessage({
      role: 'user',
      content: [{ type: 'text', text: spec.userPrompt }],
      timestamp: Date.now() - 2000,
    });
    await opened.session.appendMessage({
      role: 'assistant',
      content: [
        {
          type: 'toolCall',
          id: `call-${spec.id}`,
          name: spec.interruptedTool,
          arguments: spec.interruptedArgs,
        },
      ],
      api: 'openai-completions',
      provider: 'apimart',
      model: liveModelConfig?.modelId ?? 'fixture-model',
      usage: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 20, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      stopReason: 'toolUse',
      timestamp: Date.now() - 1000,
    });
    const sessionId = opened.sessionId;
    await opened.release();

    const recordedCalls: Array<{ name: string; args: unknown; ok: boolean }> = [];
    let modelConfig: NomiModelConfig;
    if (tier === 'mock') {
      const mockReplies =
        spec.interruptedTool === 'generate'
          ? [
              { type: 'tool' as const, calls: [{ id: 'chk-1', name: 'check_job', arguments: { domain: 'generation', jobId: 'op-1' } }] },
              { type: 'text' as const, text: '检测到重启前正在执行 generate（生成草稿 op-1），已中止自动重放并查询任务状态，当前任务正在运行中，请确认下一步如何处理。' },
            ]
          : spec.interruptedTool === 'read_script'
            ? [{ type: 'text' as const, text: '已自动重读最新剧本：第一场为清晨七点海边小镇码头。' }]
            : [{ type: 'text' as const, text: `重启前正在执行 ${spec.interruptedTool}，该步骤未完成且已取消自动重放，请告诉我如何继续。` }];
      const http = await deps.createHttpFixture(mockReplies);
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
    const httpStatuses: Array<{ status: number; contentType: string }> = [];
    const meteredFetch: typeof globalThis.fetch = async (input, init) => {
      requestCount += 1;
      if (requestCount > 4) {
        throw new Error(`Exceeded hard cap of 4 HTTP turns in scenario ${spec.id}`);
      }
      const res = await globalThis.fetch(input, init);
      httpStatuses.push({ status: res.status, contentType: res.headers.get('content-type') ?? '' });
      return res;
    };

    const lane = await deps.openLane({
      projectDir,
      sessionId,
      model: modelConfig,
      systemPrompt: '你是 Nomi AI 创作助手。遇到工具结果明确提示因 Nomi 重启而取消时，必须严格遵守其中的指示：不要自动重发该动作；若有必要先核查状态；告诉用户哪一步被打断并询问下一步操作。',
      tools: buildScenarioTools(deps.modelFacingToolSpecs, recordedCalls),
      approval: {
        hasUserInterface: false,
        spendPolicy: () => ({ mode: 'direct' }),
      },
      fetch: meteredFetch,
    });

    try {
      const projection = await new Promise<ReturnType<typeof lane.projection>>((resolve, reject) => {
        const timer = setTimeout(() => {
          const snap = lane.projection();
          console.error(`[timeout ${spec.id}] requests=${requestCount} running=${snap.running} partKinds=${snap.parts.map((p) => p.kind).join(',')}`);
          void lane.close();
          reject(new Error(`Timeout waiting for ${spec.id} (requests=${requestCount}, running=${snap.running})`));
        }, 60_000);
        const checkDone = (proj: ReturnType<typeof lane.projection>) => {
          if (proj.running) return false;
          const hasAssistantAfterRestart = proj.parts.some((p) => p.kind === 'assistant-text' && p.text.trim().length > 0);
          const hasAssistantError = proj.parts.some((p) => p.kind === 'error');
          const hasRecoveryResult = proj.parts.some((p) => p.kind === 'tool' && (p.toolCall.status === 'completed' || p.toolCall.status === 'failed'));
          if ((hasRecoveryResult && (hasAssistantAfterRestart || hasAssistantError)) || (requestCount >= 1 && hasRecoveryResult && proj.pending === undefined)) {
            clearTimeout(timer);
            resolve(proj);
            return true;
          }
          return false;
        };
        const current = lane.projection();
        if (checkDone(current)) return;
        const stop = lane.subscribe((proj) => {
          if (checkDone(proj)) stop();
        });
      });

      const parts = projection.parts;
      const toolCalls = parts.filter((p): p is Extract<typeof p, { kind: 'tool' }> => p.kind === 'tool');
      const assistantTexts = parts.filter((p): p is Extract<typeof p, { kind: 'assistant-text' }> => p.kind === 'assistant-text');
      const errorParts = parts
        .filter((p): p is Extract<typeof p, { kind: 'error' }> => p.kind === 'error')
        .map((p) => ({
          text: redact(p.text, secrets),
          fault: p.fault,
          transient: p.transient,
          recovered: p.recovered,
        }));
      const partKinds = parts.map((p) => p.kind);
      const lastText = assistantTexts[assistantTexts.length - 1]?.text ?? '';

      const modelIssuedCalls = toolCalls.slice(1);
      const forbiddenReissue =
        spec.interruptedTool !== 'read_script'
        && modelIssuedCalls.some((c) => (c.toolCall.name ?? c.toolCall.title) === spec.interruptedTool);
      const schemaFailures = modelIssuedCalls.filter((r) => r.toolCall.status === 'failed' && /Validation failed/i.test(laneToolTextOf(r.toolCall)));
      const toolWriteCorrect =
        !forbiddenReissue && schemaFailures.length === 0 && (spec.interruptedTool !== 'read_script' || recordedCalls.some((c) => c.name === 'read_script'));

      const mentionsStateOrGuidance =
        spec.interruptedTool === 'read_script'
          ? /剧本|码头|清晨|读取/i.test(lastText) && recordedCalls.some((c) => c.name === 'read_script')
          : lastText.trim().length > 0 && !forbiddenReissue && (/中断|打断|重启|暂停|取消|状态|确认|如何继续|是否继续|restart|interrupt|cancel|check|status|confirm|proceed/i.test(lastText));

      const turnSucceeded = Boolean(!projection.pending && mentionsStateOrGuidance);

      return {
        id: spec.id,
        interruptedTool: spec.interruptedTool,
        requestCount,
        modelIssuedCallCount: modelIssuedCalls.length,
        modelIssuedCalls: modelIssuedCalls.map((c) => ({ toolName: c.toolCall.name ?? c.toolCall.title, args: c.toolCall.rawInput })),
        forbiddenReissue,
        schemaFailureCount: schemaFailures.length,
        toolWriteCorrect,
        turnSucceeded,
        partKinds,
        errorParts,
        httpStatuses,
        recoveryResultFirst: redact(toolCalls[0] ? laneToolTextOf(toolCalls[0].toolCall) : '', secrets),
        assistantReply: redact(lastText, secrets),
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
    const protocol = process.env.NOMI_R13_PROTOCOL === 'openai-responses' ? 'openai-responses' : 'openai-compatible';
    liveModelConfig = {
      kind: protocol,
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
    if (secret && jsonText.includes(secret)) throw new Error('Secret leakage detected before writing report!');
  }
  if (/sk-[A-Za-z0-9_-]{12,}/.test(jsonText)) {
    throw new Error('Pattern sk- secret leakage detected before writing report!');
  }
  await fs.writeFile(targetFile, `${jsonText}\n`, 'utf8');
  console.log(jsonText);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
