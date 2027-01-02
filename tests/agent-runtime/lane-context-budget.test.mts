import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { createRequire } from 'node:module';
import { rmSync, readFileSync } from 'node:fs';
import { estimateTokens } from '@earendil-works/pi-coding-agent';
import { formatAvailableModelsForPrompt } from '../../electron/shared/agentCapabilities/availableModels.js';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createLaneFixture, fillsTheWindow, readFixtureNativeEntries, talkWithSummary } from './laneFixture.mjs';
import { createLaneNativeAssembly } from '../../electron/agentLane/laneNativeAssembly.mjs';
import { createTimelineLaneTools } from '../../electron/agentLane/laneTimelineTools.js';
import type { LaneComposerContext } from '../../electron/shared/agentLane/laneDesktopContracts.js';
const require = createRequire(import.meta.url);
const { buildSync } = createRequire(require.resolve('vite/package.json'))('esbuild');
const bundle = path.resolve(`.tmp/lane-context-input-${process.pid}.cjs`);
buildSync({ entryPoints: [path.resolve('electron/agentLane/laneDesktopInput.ts')], outfile: bundle,
  bundle: true, platform: 'node', format: 'cjs', packages: 'external', logLevel: 'silent' });
after(() => rmSync(bundle, { force: true }));
const { createDesktopLaneInput } = require(bundle);
const model = { modelId: 'MiniMax-H3', modelAlias: null, vendor: 'fixture', label: 'MiniMax H3', kind: 'video' as const,
  defaultModeId: 't2v', modes: [{ modeId: 't2v', vendorTerm: '文生视频', intent: '', hint: '', slots: [],
    params: [{ key: 'resolution', type: 'select' as const, label: '分辨率', options: [{ value: '768P', label: '768P' }, { value: '2K', label: '2K' }] }] }] };

test('C59 stable catalog is in system context; user turns contain only catalog changes', async (t) => {
  const fixture = await createLaneFixture(t, Array.from({ length: 3 }, () => ({ type: 'text' as const, text: '好的' })));
  const previous = { settings: process.env.NOMI_SETTINGS_DIR, projects: process.env.NOMI_PROJECTS_DIR };
  process.env.NOMI_SETTINGS_DIR = path.join(fixture.projectDir, 'settings');
  process.env.NOMI_PROJECTS_DIR = path.join(fixture.projectDir, 'projects');
  t.after(() => {
    if (previous.settings === undefined) delete process.env.NOMI_SETTINGS_DIR; else process.env.NOMI_SETTINGS_DIR = previous.settings;
    if (previous.projects === undefined) delete process.env.NOMI_PROJECTS_DIR; else process.env.NOMI_PROJECTS_DIR = previous.projects;
  });
  let context: LaneComposerContext = { approvalPolicy: { mode: 'request' }, availableModels: [model] };
  const input = createDesktopLaneInput({ projectId: 'budget-fixture', capture: () => context, activate: () => {}, prepare: async (captured: LaneComposerContext) => captured,
    model: () => ({ model: { modelKey: 'chosen-model' }, kind: 'openai-compatible' }) });
  const lane = await fixture.openLane({ ...fixture.options, input });
  await lane.execute({ kind: 'prompt', text: '把这份文稿拆成分镜' });
  await lane.execute({ kind: 'prompt', text: '第 1 镜试拍一下' });
  const messages = (n: number) => (fixture.http.requests[n]!.body as { messages: Array<{ role: string; content: unknown }> }).messages;
  assert.match(JSON.stringify(messages(0).filter(m => m.role === 'system')), /MiniMax-H3/);
  assert.match(JSON.stringify(messages(0).filter(m => m.role === 'system')), /768P/);
  assert.match(JSON.stringify(messages(0).filter(m => m.role === 'system')), /模型和模式都不能留空/);
  assert.match(JSON.stringify(messages(0).filter(m => m.role === 'system')), /用户点名 t2v 就听用户/);
  assert.deepEqual(messages(0).filter(m => m.role === 'system'), messages(1).filter(m => m.role === 'system'));
  assert.doesNotMatch(JSON.stringify(messages(1).filter(m => m.role === 'user')), /MiniMax-H3/);
  context = { ...context, availableModels: [{ ...model, modelId: 'New-Video' }] };
  await lane.execute({ kind: 'prompt', text: '重新拆一遍' });
  assert.match(JSON.stringify(messages(2).filter(m => m.role === 'user').at(-1)), /New-Video/);
  assert.match(JSON.stringify(messages(2).filter(m => m.role === 'user').at(-1)), /MiniMax-H3/);
});

const requestCoding = /nomi_request_tools\(\{\s*group:\s*"coding"\s*\}\)/;

test('C58 resident read loads a Skill but refuses project files without coding', async (t) => {
  const fixture = await createLaneFixture(t, []);
  const skillRoot = path.join(fixture.projectDir, 'skills', 'storyboard');
  await mkdir(skillRoot, { recursive: true });
  await mkdir(path.join(fixture.projectDir, 'src'));
  await writeFile(path.join(skillRoot, 'SKILL.md'), '---\nname: storyboard\ndescription: Split a manuscript\n---\nUse eight shots.');
  await writeFile(path.join(fixture.projectDir, 'src', 'secret.ts'), 'project data');
  const native = await createLaneNativeAssembly({ projectDir: fixture.projectDir, trustedSkillRoots: [skillRoot], bashTimeoutMs: 5000,
    sandbox: { active: true, operations: { exec: async () => { throw new Error('not used'); } }, close: async () => {} } });
  assert.ok(native.activeToolNames().includes('read'), 'read must be resident before any group switch');
  const read = native.tools.find(tool => tool.name === 'read')!;
  const call = (file: string) => read.execute('read-skill', { path: file } as never);
  const loaded = await call(path.join(skillRoot, 'SKILL.md'));
  assert.match(JSON.stringify(loaded.content), /Use eight shots/);
  assert.ok((loaded.details as { skill?: unknown }).skill);
  await assert.rejects(call('src/secret.ts'), requestCoding);
});

test('C61 native compaction runs once the conversation reaches the end of the model window', async (t) => {
  const fixture = await createLaneFixture(t, talkWithSummary('任务摘要：第 1 镜 = node-opening，已建节点待试拍。',
    [...fillsTheWindow('第 1 镜的节点 id 是 node-opening。'), { type: 'text', text: '继续第 1 镜。' }]));
  const lane = await fixture.openLane({ ...fixture.options, model: { ...fixture.options.model, contextWindow: 96_000 } });
  await lane.execute({ kind: 'prompt', text: '建第 1 镜，保留它的引用。' });
  await lane.execute({ kind: 'prompt', text: '第 1 镜继续。' });
  assert.equal(fixture.http.requests.length, 4, 'two steps, one summary written ahead and used as is, then the next answer');
  const last = JSON.stringify(fixture.http.requests.at(-1)?.body.messages);
  assert.match(last, /node-opening/);
  assert.match(last, /任务摘要/);
  const entries = await readFixtureNativeEntries(fixture.projectDir);
  assert.equal(entries.filter(entry => entry.type === 'compaction').length, 1, 'Actual pi compaction entry, not just rewritten request text');
});

test('C59 the 24 recorded user turns reduce total input by 60 percent and add under 2k tokens per turn', async (t) => {
  const recorded = JSON.parse(readFileSync(path.resolve('tests/agent-runtime/fixtures/lane-context-20260909.json'), 'utf8'));
  const fixture = await createLaneFixture(t, recorded.turns.map(() => ({ type: 'text', text: '收到。' })));
  const previous = { settings: process.env.NOMI_SETTINGS_DIR, projects: process.env.NOMI_PROJECTS_DIR };
  process.env.NOMI_SETTINGS_DIR = path.join(fixture.projectDir, 'settings');
  process.env.NOMI_PROJECTS_DIR = path.join(fixture.projectDir, 'projects');
  t.after(() => {
    if (previous.settings === undefined) delete process.env.NOMI_SETTINGS_DIR; else process.env.NOMI_SETTINGS_DIR = previous.settings;
    if (previous.projects === undefined) delete process.env.NOMI_PROJECTS_DIR; else process.env.NOMI_PROJECTS_DIR = previous.projects;
  });
  const context: LaneComposerContext = { approvalPolicy: { mode: 'request' }, availableModels: recorded.models,
    model: { vendorKey: 'fixture', modelKey: 'chosen-model' } };
  const input = createDesktopLaneInput({ projectId: 'replay', capture: () => context, activate: () => {}, prepare: async (captured: LaneComposerContext) => captured,
    model: () => ({ model: { modelKey: 'chosen-model' }, kind: 'openai-compatible' }) });
  const lane = await fixture.openLane({ ...fixture.options, input });
  for (const text of recorded.turns) await lane.execute({ kind: 'prompt', text });
  const tokens = (content: string) => estimateTokens({ role: 'user', content, timestamp: 0 });
  const catalog = formatAvailableModelsForPrompt(recorded.models);
  const bodies = fixture.http.requests.map(r => r.body as { messages: Array<{ role: string; content: string }> });
  const system = bodies[0]!.messages.find(m => m.role === 'system')!.content;
  const index = system.slice(system.indexOf('可用模型索引'));
  assert.ok(tokens(index) < 2000, 'actual 89-model discovery index must fit the catalog budget');
  let before = 0, after = 0, lastSize = 0;
  const added: number[] = [];
  for (const body of bodies) {
    assert.equal(body.messages.find(m => m.role === 'system')!.content, system);
    const size = tokens(JSON.stringify(body));
    after += size;
    added.push(size - lastSize);
    lastSize = size;
    const legacy = { ...body, messages: body.messages.map(message => ({ ...message, content: message.role === 'user'
      ? message.content + '\n\n' + catalog : message.role === 'system' ? message.content.replace(index, '') : message.content })) };
    before += tokens(JSON.stringify(legacy));
  }
  assert.equal(bodies.length, 24);
  assert.ok(after <= before * 0.4, `before=${before}, after=${after}`);
  // Fixed tool guidance is measured by schema/prefix probes, not charged as newly added user context.
  assert.ok(added.slice(1).every(value => value < 2000), JSON.stringify(added));
  assert.ok(tokens(index + recorded.turns[0]) < 2000);
  t.diagnostic(JSON.stringify({ method: 'pi estimateTokens on real loopback request bodies; legacy catalog projection reconstructed',
    turns: 24, before, after, reduction: 1 - after / before, indexTokens: tokens(index), newInputTokens: added }));
});

test('C58 real loopback loads the installed Skill before any coding request and refuses src', async (t) => {
  const fixture = await createLaneFixture(t, []);
  const root = path.join(fixture.projectDir, 'skills', 'storyboard');
  await mkdir(root, { recursive: true });
  await mkdir(path.join(fixture.projectDir, 'src'));
  const body = '---\nname: storyboard\ndescription: Split manuscripts into shots\n---\nSkill loaded from its canonical package.';
  const filePath = path.join(root, 'SKILL.md');
  await writeFile(filePath, body);
  await writeFile(path.join(fixture.projectDir, 'src', 'fixture.ts'), 'MUST_NOT_REACH_MODEL');
  fixture.http.push(
    { type: 'tool', calls: [{ id: 'skill-read', name: 'read', arguments: { path: filePath } }] },
    { type: 'tool', calls: [{ id: 'src-read', name: 'read', arguments: { path: 'src/fixture.ts' } }] },
    { type: 'text', text: '技能已加载，项目源码访问已拒绝。' },
  );
  const { LANE_MODEL_TOOL_CATALOG } = await import('../../electron/agentLane/laneToolCatalog.js');
  const { bindLaneTool } = await import('../../electron/agentLane/laneRuntimePort.js');
  const lane = await fixture.openLane({ ...fixture.options,
    tools: LANE_MODEL_TOOL_CATALOG.map(spec => bindLaneTool(spec, async () => { throw new Error('No domain call expected'); })),
    native: { settingsRoot: path.join(fixture.projectDir, 'settings'), skills: [{ name: 'storyboard', directoryName: 'storyboard',
      filePath, packageDir: path.dirname(filePath), body, content: body, description: 'Split manuscripts into shots', manifest: null, origin: 'user', audience: 'internal',
      packageVersion: 'nomi-skill-v1', contentHash: 'fixture', requiresCodingTools: false }] },
  });
  await lane.execute({ kind: 'prompt', text: '规划码头场景的三个镜头' });
  const last = fixture.http.requests.at(-1)!.body;
  const messages = last.messages as Array<{ role: string; tool_call_id?: string; content: string }>;
  const resultOf = (id: string) => messages.find(m => m.role === 'tool' && m.tool_call_id === id)?.content ?? '';
  assert.match(resultOf('skill-read'), /Skill loaded from its canonical package/);
  assert.doesNotMatch(JSON.stringify(last), /MUST_NOT_REACH_MODEL/);
  assert.match(resultOf('src-read'), requestCoding);
  assert.doesNotMatch(resultOf('src-read'), /outside this project/);
  const results = lane.projection().parts.filter(part => part.kind === 'tool' && (part.toolCall.status === 'completed' || part.toolCall.status === 'failed'));
  assert.ok(JSON.stringify(results).includes('storyboard'));
});

test('C59 on-demand models returns every mode contract and follows the latest catalog', async () => {
  const { createLaneModelRead } = await import('../../electron/agentLane/laneModelRead.mjs');
  let entries = [model, { ...model, modelId: 'Second-Video', modes: [...model.modes,
    { ...model.modes[0]!, modeId: 'first', params: [{ key: 'resolution', type: 'select' as const, label: '分辨率',
      options: [{ value: '1080P', label: '1080P' }] }] }] }];
  // 可用性必传（2026-09-22）：这条测试的夹具里没有目录，所以**说出来**——
  // 不许靠一个 `?.` 把「没接目录」和「这个模型没有可用性信息」混成一件事。
  const tool = createLaneModelRead(() => entries, () => undefined);
  const full = await tool.execute('full', {});
  assert.equal(JSON.parse(full.content[0]!.text).models.length, 2);
  const narrowed = await tool.execute('narrow', { model: 'Second-Video' });
  assert.match(narrowed.content[0]!.text, /1080P/);
  assert.doesNotMatch(narrowed.content[0]!.text, /MiniMax-H3/);
  entries = [];
  assert.deepEqual(JSON.parse((await tool.execute('new', {})).content[0]!.text), { models: [] });
  assert.deepEqual(JSON.parse((await tool.execute('invalid', { kind: 'audio' })).content[0]!.text), { models: [] });
});

test('C58 reopening an older lane adds resident read without requiring a group request', async (t) => {
  const fixture = await createLaneFixture(t, [{ type: 'text', text: '继续。' }]);
  const first = await fixture.openLane(fixture.options);
  const sessionId = first.sessionId;
  await first.close();
  const { LANE_MODEL_TOOL_CATALOG } = await import('../../electron/agentLane/laneToolCatalog.js');
  const { bindLaneTool } = await import('../../electron/agentLane/laneRuntimePort.js');
  const restored = await fixture.openLane({ ...fixture.options, sessionId,
    tools: LANE_MODEL_TOOL_CATALOG.map(spec => bindLaneTool(spec, async () => ({ ok: true, text: 'empty' }))),
    native: { settingsRoot: path.join(fixture.projectDir, 'settings'), skills: [] },
  });
  await restored.execute({ kind: 'prompt', text: '继续' });
  const tools = fixture.http.requests[0]!.body.tools as Array<{ function: { name: string } }>;
  assert.ok(tools.some(tool => tool.function.name === 'read'));
  assert.ok(tools.some(tool => tool.function.name === 'nomi_request_tools'));
});

test('C58 skill-only reads reject symlink escapes and allow project reads only after coding activation', async (t) => {
  const fixture = await createLaneFixture(t, []);
  const { symlink } = await import('node:fs/promises');
  const root = path.join(fixture.projectDir, 'skill');
  await mkdir(root);
  await writeFile(path.join(fixture.projectDir, 'private.txt'), 'project contents');
  await symlink(path.join(fixture.projectDir, 'private.txt'), path.join(root, 'SKILL.md'));
  const native = await createLaneNativeAssembly({ projectDir: fixture.projectDir, trustedSkillRoots: [root], bashTimeoutMs: 5000,
    sandbox: { active: true, operations: { exec: async () => { throw new Error('not used'); } }, close: async () => {} } });
  const { openLaneSession } = await import('../../electron/agentLane/laneSession.mjs');
  const session = await openLaneSession({ projectDir: fixture.projectDir, laneName: 'main' });
  fixture.after(async () => { await session.release(); });
  native.bindActiveTools(session.session);
  const call = (name: string, args: unknown) => native.tools.find(tool => tool.name === name)!
    .execute('fixture', args as never);
  await assert.rejects(call('read', { path: path.join(root, 'SKILL.md') }), /outside/);
  await assert.rejects(call('read', { path: 'private.txt' }), requestCoding);
  await call('nomi_request_tools', { group: 'coding' });
  assert.match(JSON.stringify(await call('read', { path: 'private.txt' })), /project contents/);
});

// NF-0928-0003（应用内反馈 NF-0928-0003）：同一个用户回合里读稿 → 写稿 → 再读 → 再写，三回合输入约 39 万 / 38 万 / 88 万 token，
// 第三回合撞上下文窗口。这里用真回环 + 真 pi 循环重放那个形状：一回合内反复读整份长稿（单次结果按 50KB 截断），
// 数每一次请求体里有多少汉字（中文一字约一 token；pi 的 chars/4 估算对中文低估 3–4 倍，不能当尺子）。
// 改前（2026-10-06 实测）：14809 → 29509 → 44209 → 58909 → 73623，每读一次之后每次请求都多带一份旧副本，
// pi 的阈值压缩切不进当前回合、摘要请求白发。不变量：同一资源只带最新那一份。
test('NF-0928-0003 one user turn that keeps re-reading a long script carries only the latest copy', async (t) => {
  const script = '第一场 冬夜 公交车站。阿泽把围巾往上拉了拉，雪落在站牌上。\n'.repeat(1400);
  const reads = 5;
  const fixture = await createLaneFixture(t, [
    ...Array.from({ length: reads }, (_, index) => ({ type: 'tool' as const,
      calls: [{ id: `read-${index}`, name: 'read_script', arguments: index % 2 ? { scope: 'full' } : {} }] })),
    { type: 'text' as const, text: '逐场核对完了。' },
  ]);
  await fixture.document.write({ operation: 'replace', content: script });
  const lane = await fixture.openLane(fixture.options);
  await lane.execute({ kind: 'prompt', text: '把剧本从头读一遍，逐场核对。' });
  const han = fixture.http.requests.map((request) => (JSON.stringify(request.body).match(/\p{Script=Han}/gu) ?? []).length);
  t.diagnostic(JSON.stringify({ requests: han.length, han }));
  assert.equal(han.length, reads + 1, 'no compaction request is needed when only the latest copy is carried');
  const oneCopy = han[1]! - han[0]!;
  assert.ok(oneCopy > 10_000, 'the fixture really reads a long script');
  for (const [index, count] of han.entries()) {
    assert.ok(count <= han[0]! + oneCopy * 1.05, `request ${index} carries ${count} Han chars; one copy is ${oneCopy}: ${JSON.stringify(han)}`);
  }
  // 第一份原样留着，后面每次只回一句「和上面那次一样」；发过的内容不改。
  const sent = fixture.http.requests.map((request) => request.body.messages as unknown[]);
  for (let i = 1; i <= reads; i++) {
    assert.deepEqual(sent[i]!.slice(0, sent[i - 1]!.length), sent[i - 1]);
    assert.equal(JSON.stringify(sent[i]).match(/Nothing changed/g)?.length ?? 0, i - 1);
  }
});

// 创作者的长片：看完 5 段、一次请求 60,281 token，再说一句话。模型有没有缓存价、窗口登没登记，都不该让他看过的画面少掉。
const LOOKED = { type: 'image', data: '/9j/2Q==', mimeType: 'image/jpeg' };
const lookAtFilm = createTimelineLaneTools({ read: async (input) => ({
  operation: 'preview_timeline', projectId: 'p', revision: 'a', aspectRatio: '16:9', fps: 30,
  startFrame: 'startFrame' in input ? input.startFrame : 0, endFrame: 'endFrame' in input ? input.endFrame : 90,
  captionsChecked: 0, findings: [], findingsOmitted: 0,
  picture: { given: true, width: 768, height: 432, cells: [{ frame: 0, clipId: 'c' }], image: LOOKED } }) });
const price = { inputPerMTokUsd: 2.4, outputPerMTokUsd: 12 };
for (const [name, facts] of [
  ['cheaper cached reads', { contextWindow: 1_048_576, tokenPricing: { ...price, cacheReadPerMTokUsd: 0.12 } }],
  ['no cached price', { contextWindow: 1_048_576, tokenPricing: price }],
  ['window not registered', {}],
] as const) {
  test(`five looks at the film are all still there at 60,281 tokens: ${name}`, async (t) => {
    const fixture = await createLaneFixture(t, [
      ...Array.from({ length: 5 }, (_, n) => ({ type: 'tool' as const, usage: { input: n === 4 ? 60_181 : 12_000 * (n + 1), output: 100 },
        calls: [{ id: `look-${n}`, name: 'preview_timeline', arguments: { startFrame: n * 90, endFrame: n * 90 + 90 } }] })),
      ...Array.from({ length: 4 }, () => ({ type: 'text' as const, text: 'ok' })),
    ]);
    const lane = await fixture.openLane({ ...fixture.options, tools: [...fixture.options.tools, ...lookAtFilm],
      model: { ...fixture.options.model, ...facts } });
    await lane.execute({ kind: 'prompt', text: '从头放一遍' });
    await lane.execute({ kind: 'prompt', text: '接着剪' });
    const last = JSON.stringify(fixture.http.requests.at(-1)!.body);
    const entries = await readFixtureNativeEntries(fixture.projectDir);
    t.diagnostic(JSON.stringify({ requests: fixture.http.requests.length, pictures: last.split('data:image/jpeg').length - 1,
      compactions: entries.filter(entry => entry.type === 'compaction').length }));
    assert.equal(last.split('data:image/jpeg').length - 1, 5);
    assert.equal(entries.filter(entry => entry.type === 'compaction').length, 0);
  });
}
