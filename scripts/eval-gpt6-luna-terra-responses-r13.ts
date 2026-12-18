import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyBuiltinSeeds } from '../electron/catalog/seedBuiltins';
import { CURRENT_CATALOG_VERSION } from '../electron/catalog/types';
import { nomiModelConfigFor } from '../electron/ai/vendorModelConnection';
import { UPSTREAM_TEXT_MODEL_FACTS } from '../electron/shared/modelFacts.generated';
import { createDocumentLaneTools } from '../electron/agentLane/laneDocumentTools';

const modelIds = ['gpt-6-luna', 'gpt-6.1-terra'] as const;
type ModelId = typeof modelIds[number];
type Tier = 'mock' | 'single';
const evidenceDir = fileURLToPath(new URL('../docs/evidence/2026-12-18-gpt6-luna-terra-responses-r13/', import.meta.url));
const outputLimit = 1024;

function seededConnection(modelId: ModelId, credential: string, localOrigin?: string) {
  const now = new Date().toISOString();
  const { state } = applyBuiltinSeeds({
    version: CURRENT_CATALOG_VERSION, vendors: [], models: [], mappings: [], apiKeysByVendor: {},
  }, now);
  const vendor = state.vendors.find(row => row.key === 'apimart');
  const fresh = state.models.find(row => row.vendorKey === 'apimart' && row.kind === 'text' && row.modelKey === modelId);
  if (!vendor || !fresh) throw new Error('missing seed');
  const connection = localOrigin ? { ...vendor, baseUrlHint: localOrigin } : vendor;
  const initial = nomiModelConfigFor(connection, fresh, credential);

  // 复现已有推理设置、缺协议的目录。只写用户的推理设置，协议必须由启动对账补回。
  const { thinkingLevelMap } = UPSTREAM_TEXT_MODEL_FACTS[modelId];
  const existing = { ...fresh, meta: { reasoning: true, thinkingLevelMap } };
  const upgraded = applyBuiltinSeeds({ ...state, models: [existing] }, now).state;
  const healed = upgraded.models.find(row => row.vendorKey === vendor.key && row.modelKey === modelId);
  if (!healed) throw new Error('missing upgraded model');
  const config = nomiModelConfigFor(connection, healed, credential);
  if (initial.kind !== config.kind || config.modelId !== modelId || !config.reasoning) throw new Error('seed mismatch');
  return { ...config, maxOutputTokens: outputLimit };
}

async function sample(modelId: ModelId, tier: Tier, credential: string) {
  const [{ Agent }, { createModels }, { createNomiProvider }, { createLaneStreamFn, LANE_STREAM_WATCHDOG },
    { createLaneTools }, { createHttpFixture }] = await Promise.all([
    import('@earendil-works/pi-agent-core'), import('@earendil-works/pi-ai'),
    import('../electron/agentLane/laneModelProvider.mjs'), import('../electron/agentLane/laneProviderGuard.mjs'),
    import('../electron/agentLane/laneTools.mjs'), import('../tests/agent-runtime/httpFixture.mjs'),
  ]);
  const fixture = tier === 'mock' ? await createHttpFixture([
    { type: 'tool', calls: [{ id: 'call_read', name: 'read_script', arguments: { scope: 'full' } }] },
  ]) : undefined;
  const result = {
    modelId, path: '', status: 0, requestCount: 0, reasoningWithTool: false,
    toolCallCorrect: false, turnSucceeded: false, countsAsR13RealModel: tier === 'single',
  };
  try {
    const origin = fixture ? new URL(fixture.baseURL).origin : 'https://api.apimart.ai';
    const config = seededConnection(modelId, credential, fixture ? origin : undefined);
    let attempts = 0;
    const meteredFetch: typeof fetch = async (input, init) => {
      if (++attempts !== 1) throw new Error('one request per model');
      const request = new Request(input, init);
      const url = new URL(request.url);
      if (url.origin !== origin || url.pathname !== '/v1/responses' || request.method !== 'POST') {
        throw new Error('unexpected destination');
      }
      const body = await request.clone().json() as {
        model?: string; input?: unknown[]; max_output_tokens?: number; reasoning?: { effort?: string };
        tools?: Array<{ type: string; name: string }>;
      };
      result.reasoningWithTool = body.reasoning?.effort === 'medium'
        && body.tools?.some(tool => tool.type === 'function' && tool.name === 'read_script') === true;
      if (!result.reasoningWithTool || body.model !== modelId || !Array.isArray(body.input)
        || body.max_output_tokens !== outputLimit) throw new Error('unexpected payload');
      result.path = url.pathname;
      result.requestCount++;
      const response = await fetch(request, { redirect: 'error',
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(60_000)]) });
      result.status = response.status;
      return response;
    };
    const { provider, model, credentials } = await createNomiProvider(config, meteredFetch, LANE_STREAM_WATCHDOG);
    const models = createModels({ credentials });
    models.setProvider(provider);
    const reads: string[] = [];
    const tools = createDocumentLaneTools({
      read: async scope => { reads.push(scope); return { text: 'Scene one. Dawn at the pier.' }; },
      write: async () => { throw new Error('read only'); },
    }).filter(tool => tool.name === 'read_script');
    const systemPrompt = 'Use the requested tool exactly once. Do not answer in prose.';
    const stream = createLaneStreamFn(models, {
      model: config, fetch: meteredFetch, projectDir: process.cwd(), tools, systemPrompt,
    });
    // 工具执行后由引擎正常结束这一回合，不再请求模型生成总结。
    const agent = new Agent({
      initialState: { model, systemPrompt, tools: createLaneTools(tools), thinkingLevel: 'medium' },
      identity: { attribution: null },
      streamFn: (chosen, ctx, options) => stream(chosen, ctx, { ...options, maxRetries: 0 }),
      finishTurn: ({ message, toolResults }) => {
        const calls = message.content.filter(part => part.type === 'toolCall');
        const [call] = calls;
        const [output] = toolResults;
        result.toolCallCorrect = message.stopReason === 'toolUse' && calls.length === 1 && call?.name === 'read_script'
          && reads.length === 1 && reads[0] === 'full' && toolResults.length === 1
          && output?.toolCallId === call.id && !output.isError;
        return { action: 'end' };
      },
    });
    let ended = false;
    agent.subscribe(event => { if (event.type === 'agent_end') ended = true; });
    await agent.prompt('Call read_script once with scope full to read the entire current script.');
    result.turnSucceeded = ended && !agent.state.isStreaming && !agent.state.errorMessage && result.toolCallCorrect
      && attempts === 1 && result.requestCount === 1 && result.status === 200;
    return result;
  } finally {
    await fixture?.close();
  }
}

async function main() {
  const args = process.argv.slice(2);
  const tier = args.length === 1 && args[0] === '--mock' ? 'mock'
    : args.length === 2 && args[0] === '--tier' && args[1] === 'single' ? 'single' : undefined;
  if (!tier) throw new Error('invalid arguments');
  const credential = tier === 'mock' ? 'local-fixture' : process.env.APIMART_API_KEY?.trim();
  if (!credential) throw new Error('missing credential');
  const results = [];
  for (const id of modelIds) {
    const result = await sample(id, tier, credential);
    results.push(result);
    if (!result.turnSucceeded) break;
  }
  const passed = results.length === modelIds.length && results.every(row => row.turnSucceeded);
  const report = {
    tier, countsAsR13RealModel: tier === 'single', recordedAt: new Date().toISOString(),
    totalRequests: results.reduce((n, row) => n + row.requestCount, 0), passed, results,
  };
  // 只输出固定模型名、已校验的路径、数字和布尔值。禁止持久化请求头、原始回包或异常消息。
  const json = JSON.stringify(report, null, 2);
  await fs.mkdir(evidenceDir, { recursive: true });
  await fs.writeFile(path.join(evidenceDir, `eval-${tier}.json`), `${json}\n`);
  console.log(json);
  if (!passed) process.exitCode = 1;
}

main().catch(() => {
  console.error('Probe failed before completion. Check the tier, environment and runtime.');
  process.exitCode = 1;
});
