import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { bindLaneTool } from '../electron/agentLane/laneRuntimePort';
import { modelFacingToolSpecs } from '../electron/shared/agentCapabilities/modelFacingToolRegistry';
import type { NomiModelConfig } from '../electron/shared/agentLane/laneModelConfig';
import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const evidenceDir = path.join(root, 'docs/evidence/2026-12-18-strict-sampling-r13');
const requestLimit = 4;
const outputLimit = 1024;
const targets = new Set([
  'write_script', 'make_artifact', 'write_node_text', 'start_model_setup', 'check_job', 'search_library',
  'undo', 'export_video', 'cancel_job', 'save_skill', 'ask_user',
]);

type Tier = 'mock' | 'single' | 'batch';
type Scenario = { id: string; args: Record<string, unknown>; padded?: Record<string, unknown> };
const options = [{ label: '清晨' }, { label: '黄昏' }];
const question = '码头这场戏用哪个时间？';
const scenarios: Scenario[] = [
  { id: 'search_library', args: { query: '雨夜码头' }, padded: { kind: null, language: null, model: null } },
  { id: 'write_script', args: { where: 'end', content: '雨停了。\n远处传来汽笛声。' } },
  { id: 'make_artifact', args: { fileType: 'text', title: '场景清单', content: '码头\n候船室' } },
  { id: 'export_video', args: { expectedRevision: 'revision-3' },
    padded: { outputName: null, aspectRatio: null, resolution: null, quality: null } },
  { id: 'save_skill', args: {
    dirName: 'pier-light', skillMarkdown: '---\nname: pier-light\ndescription: 码头布光\n---\n用侧光照亮薄雾。',
  } },
  { id: 'ask_user', args: { questions: [{ question, options }] }, padded: {
    questions: [{ question, multiSelect: null, note: null,
      options: options.map(option => ({ ...option, id: null, description: null, recommended: null })) }],
  } },
];

function connection(fixtureURL?: string): NomiModelConfig {
  const apiKey = fixtureURL ? 'local-fixture' : process.env.APIMART_API_KEY?.trim();
  if (!apiKey) throw new Error('Missing credential');
  const url = new URL(fixtureURL ?? (process.env.APIMART_BASE_URL?.trim() || 'https://api.apimart.ai/v1'));
  if ((!fixtureURL && url.protocol !== 'https:') || url.username || url.password || url.search || url.hash
    || !['', '/v1'].includes(url.pathname.replace(/\/+$/, ''))) throw new Error('Invalid API base');
  return {
    kind: 'openai-responses', providerId: fixtureURL ? 'fixture' : 'apimart',
    modelId: fixtureURL ? 'fixture-model' : process.env.NOMI_R13_MODEL || 'gpt-6-luna',
    baseURL: url.origin + '/v1', authType: 'api-key', apiKey, reasoning: true, maxOutputTokens: outputLimit,
    // pi-ai 1.10.0 disables strict Responses tools unless the connection declares support.
    compat: { supportsStrictMode: true },
  };
}

type ResponsesBody = {
  model: string; max_output_tokens: number;
  tools: Array<{ type: string; name: string; strict?: boolean; parameters?: object }>;
  input: Array<{ type?: string }>;
};

async function sample(scenario: Scenario, tier: Tier, liveModel: NomiModelConfig | undefined) {
  const [{ openLane }, { createHttpFixture }] = await Promise.all([
    import('../electron/agentLane/laneHost.mjs'), import('../tests/agent-runtime/httpFixture.mjs'),
  ]);
  const executed: Array<{ name: string; args: unknown }> = [];
  const tools = modelFacingToolSpecs('internal').filter(spec => targets.has(spec.name)).map(spec =>
    bindLaneTool(spec, async args => {
      executed.push({ name: spec.name, args });
      return { ok: true, text: 'Recorded ' + spec.name };
    }));
  if (tools.length !== targets.size) throw new Error('Missing tool declaration');

  const projectDir = makeTempDir('nomi-strict-r13-');
  const fixture = tier === 'mock' ? await createHttpFixture([
    { type: 'tool', calls: [{ name: scenario.id, id: 'call_probe', arguments: { ...scenario.args, ...scenario.padded } }] },
    { type: 'text', text: '完成' },
  ]) : undefined;
  const result = {
    id: scenario.id, countsAsR13RealModel: tier !== 'mock', requestCount: 0, status: 0, statuses: [] as number[], path: '',
    strictPatternToolCount: 0, strictPatternToolNames: [] as string[], replayed: false,
    toolWriteCorrect: false, turnSucceeded: false,
  };
  try {
    const model = fixture ? connection(fixture.baseURL) : liveModel;
    if (!model) throw new Error('Missing model');
    let attempts = 0;
    const meteredFetch: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      if (++attempts > requestLimit || request.method !== 'POST' || request.url !== model.baseURL + '/responses') {
        throw new Error('Unexpected request');
      }
      const body = await request.clone().json() as ResponsesBody;
      result.path = new URL(request.url).pathname;
      const strict = body.tools.filter(t => t.type === 'function' && targets.has(t.name) && t.strict === true
        && JSON.stringify(t.parameters)?.includes('"pattern":'));
      result.strictPatternToolNames = [...new Set(strict.map(t => t.name))];
      result.strictPatternToolCount = result.strictPatternToolNames.length;
      // Check every POST before forwarding, including the turn that replays the tool result.
      if (body.model !== model.modelId || body.max_output_tokens !== outputLimit
        || result.strictPatternToolCount !== targets.size || body.tools.length !== targets.size) {
        throw new Error('Unexpected Responses payload');
      }
      result.replayed ||= body.input.some(item => item.type === 'function_call_output');
      result.requestCount++;
      const response = await fetch(request, {
        redirect: 'error', signal: AbortSignal.any([request.signal, AbortSignal.timeout(60_000)]),
      });
      result.status = response.status;
      result.statuses.push(response.status);
      return response;
    };

    const lane = await openLane({
      projectDir, model, tools, fetch: meteredFetch, limits: { maxModelRequests: requestLimit },
      approval: {
        hasUserInterface: false, policy: () => ({ mode: 'direct' }),
        // The only effect here is appending to executed. Real export and question handlers
        // require a UI even in direct mode and must never be bound to this probe.
        resolveSubject: ({ toolName }) => targets.has(toolName) ? {
          subject: { toolName, capabilityId: 'probe:' + toolName, effect: 'reversible_write',
            effectClass: 'reversible_local', requiresPlanReview: false, destructiveHint: false },
        } : undefined,
      },
      systemPrompt: '这是隔离的工具调用测试。只调用指定工具一次，按要求逐字传参，未指定的可选字段填 null。收到结果后只回复“完成”。',
    });
    try {
      await lane.execute({ kind: 'prompt', text: '请调用 ' + scenario.id + '，参数为 ' + JSON.stringify(scenario.args) });
      const projection = lane.projection();
      const calls = projection.parts.filter(p => p.kind === 'tool-call');
      const results = projection.parts.filter(p => p.kind === 'tool-result');
      result.toolWriteCorrect = calls.length === 1 && calls[0].toolName === scenario.id
        && results.length === 1 && results[0].toolCallId === calls[0].toolCallId && !results[0].isError
        && isDeepStrictEqual(executed, [{ name: scenario.id, args: scenario.args }]);
      result.turnSucceeded = result.toolWriteCorrect && result.replayed && result.requestCount >= 2
        && attempts === result.statuses.length && result.statuses.every(status => status === 200)
        && !projection.running && !projection.parts.some(p => p.kind === 'error')
        && projection.parts.some(p => p.kind === 'assistant-text' && !p.streaming && !p.interrupted && p.text.trim());
    } finally {
      await lane.close();
    }
  } catch {
    // Never persist exception messages, model text, headers, arguments or response bodies.
    result.turnSucceeded = false;
  } finally {
    await fixture?.close();
    cleanupTestTemp(projectDir);
  }
  return result;
}

async function main() {
  const { values } = parseArgs({ options: {
    mock: { type: 'boolean' }, tier: { type: 'string' }, scenario: { type: 'string' }, out: { type: 'string' },
  } });
  if (values.mock && values.tier !== undefined) throw new Error('Choose one tier');
  const tier = values.mock ? 'mock' : values.tier;
  if (tier !== 'mock' && tier !== 'single' && tier !== 'batch') throw new Error('Choose one tier');
  const selected = values.scenario !== undefined ? scenarios.filter(s => s.id === values.scenario)
    : tier === 'single' ? scenarios.slice(0, 1) : scenarios;
  if (!selected.length) throw new Error('Unknown scenario');
  const liveModel = tier === 'mock' ? undefined : connection();
  const results = [];
  for (const scenario of selected) {
    const row = await sample(scenario, tier, liveModel);
    results.push(row);
    if (tier !== 'mock' && !row.turnSucceeded) break;
  }
  const passed = results.length === selected.length && results.every(row => row.turnSucceeded);
  const report = {
    script: 'scripts/eval-strict-sampling-r13.ts', tier, countsAsR13RealModel: tier !== 'mock',
    providerId: liveModel?.providerId ?? 'fixture', modelId: liveModel?.modelId ?? 'fixture-model',
    recordedAt: new Date().toISOString(), totalScenarios: results.length,
    totalRequests: results.reduce((n, row) => n + row.requestCount, 0),
    toolWriteCorrect: results.filter(row => row.toolWriteCorrect).length + '/' + selected.length,
    turnSuccess: results.filter(row => row.turnSucceeded).length + '/' + selected.length,
    passed, results,
  };
  const secrets = [process.env.APIMART_API_KEY, process.env.APIMART_API_KEY_ALT].map(s => s?.trim()).filter(Boolean);
  const json = JSON.stringify(report, (_key, value: unknown) => {
    if (typeof value !== 'string') return value;
    let safe = value;
    for (const secret of secrets) if (secret) safe = safe.replaceAll(secret, '[REDACTED]');
    return safe.replace(/sk-[A-Za-z0-9._-]+/gi, '[REDACTED]');
  }, 2);
  if (secrets.some(secret => secret && json.includes(secret)) || /sk-[A-Za-z0-9._-]+/i.test(json)) {
    throw new Error('Unsafe evidence');
  }
  const suffix = values.scenario ? '-' + values.scenario : '';
  const out = values.out ? path.resolve(root, values.out) : path.join(evidenceDir, 'eval-' + tier + suffix + '.json');
  await fs.mkdir(path.dirname(out), { recursive: true });
  await fs.writeFile(out, json + '\n');
  console.log(json);
  if (!passed) process.exitCode = 1;
}

main().catch(() => {
  console.error('Strict sampling probe failed. Check arguments, credentials and runtime.');
  process.exitCode = 1;
});
