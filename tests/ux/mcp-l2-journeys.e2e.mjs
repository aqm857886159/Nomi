import { require as tsxRequire } from 'tsx/cjs/api'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import { launchNomiApp } from './_launchApp.mjs'
import { makeIsolatedDirs, packagedMcpRuntime, parseToolResult, spawnMcpStdioClient } from './_mcpJourney.mjs'
import { startFakeApimartServer, writeFakeApimartCatalog } from './_mcpL2Fixture.mjs'
import { expectAbsent, expectHidden, expectVisible, proveProbe } from './_assert.mjs'
import { ensureAgentPanelOpen, newProjectEntry, switchWorkspace } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { APPROVAL_CARD, CANVAS_PANEL, INTERVENTION_CONFIRM } from './agent-runtime-walk-support.mjs'
import { uiText } from './full-walk/invariants.mjs'
// 断连取消那条诊断的事件名派生自真相源（两条启动路共用的常量），不手抄散文：
// 手抄的那份在日志收口时静默漂成假红，正是本轨踩到的坑。
const { MCP_CANCELLED_IN_FLIGHT_EVENT } = tsxRequire('../../electron/capabilityCore/mcpStdioDiagnostics.ts', import.meta.url)
const { unwrapIpcResult } = tsxRequire('../../electron/shared/contracts/ipcResult.ts', import.meta.url)

const localeIndex = process.argv.indexOf('--locale')
const locale = localeIndex < 0 ? 'zh-CN' : process.argv[localeIndex + 1]
assert.ok(['zh-CN', 'en'].includes(locale), '--locale must be zh-CN or en')
const text = (key) => uiText(locale, key)
const dirs = makeIsolatedDirs('nomi-mcp-l2-')
const packagedBundle = process.argv.includes('--packaged')
  ? String(process.argv[process.argv.indexOf('--packaged') + 1] || '')
  : ''
const mcpRuntime = packagedBundle ? packagedMcpRuntime(packagedBundle, dirs.tempRoot) : null
const artifactDir = process.env.NOMI_MCP_L2_OUT ?? path.join(dirs.tempRoot, 'tests', 'ux', 'mcp-l2')
assert.ok(path.isAbsolute(artifactDir), 'NOMI_MCP_L2_OUT must be absolute')
fs.mkdirSync(artifactDir, { recursive: true })
const trace = (name) => path.join(artifactDir, `${name}.jsonl`)
const screenshotSize = (filePath) => {
  const bytes = fs.readFileSync(filePath)
  assert.equal(bytes.slice(0, 8).toString('hex'), '89504e470d0a1a0a')
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), bytes: bytes.length }
}
const takeScreenshot = async (win, name) => {
  const filePath = path.join(artifactDir, `${name}.png`)
  await win.screenshot({ path: filePath })
  const size = screenshotSize(filePath)
  assert.ok(size.width > 0 && size.height > 0 && size.bytes > 0, `${name} screenshot has dimensions`)
}
const resultData = (result) => result?.structuredContent?.nomiRunData || result?.structuredContent?.nomiOutcome || {}
const resultTextJson = (result) => {
  const parsed = parseToolResult(result)
  return parsed.json || resultData(result)
}
const call = async (mcp, name, args, options) => {
  const result = await mcp.callTool(name, args, options)
  if (result?.isError) {
    console.log(`  ${name} error=`, JSON.stringify(result))
    if (typeof mcp?.stderrText === 'function') console.log(`  ${name} stderr=`, mcp.stderrText())
    throw new Error(`${name}: ${parseToolResult(result).text}`)
  }
  return result
}

let gui
let provider
let mcp
let declinedClient
let landedClient
let c9bClient
let c10Client
let passed = 0
const check = (condition, message) => { assert.ok(condition, message); passed += 1; console.log(`  ✓ ${message}`) }

try {
  provider = await startFakeApimartServer({ pendingPolls: 1 })
  // Seed catalog rows only; save the synthetic key through catalog persistence after
  // GUI startup so the process that consumes it owns the safeStorage identity.
  writeFakeApimartCatalog(dirs.settingsDir, dirs.userDataDir, provider.origin, { withKey: false })
  gui = await launchNomiApp({
    name: 'mcp-l2-journeys', userDataDir: dirs.userDataDir, settingsDir: dirs.settingsDir, projectsDir: dirs.projectsDir, capabilityDir: dirs.capabilityDir,
    initialLocalStorage: { 'nomi:locale:v1': locale },
    env: {
      NOMI_APP_NAME: 'nomi',
      NOMI_CAPABILITY_DIR: dirs.capabilityDir,
      NOMI_MCP_HTTP_PORT: '0',
      NOMI_E2E_PRODUCTION_FIXTURE: '1',
      // In packaged mode app.isPackaged===true guards the fixture; opt back in
      // with the three-flag escape hatch (NOMI_E2E + NOMI_E2E_PRODUCTION_FIXTURE
      // + NOMI_E2E_PACKAGED_FIXTURE) so the export driver uses the fixture path
      // instead of reading the open project's timeline.
      ...(mcpRuntime ? { NOMI_E2E_PACKAGED_FIXTURE: '1' } : {}),
      NOMI_E2E_FIXTURE_BASE_URL: provider.origin,
      NOMI_E2E_FIXTURE_API_KEY: 'mcp-l2-loopback-key',
    },
    args: ['--disable-gpu', '--disable-software-rasterizer'], settleMs: 0, syntheticCredentialStorage: true,
    ...(mcpRuntime ? { executablePath: mcpRuntime.executablePath } : {}),
  })
  const win = gui.win
  await newProjectEntry(win).click()
  await win.waitForFunction(() => window.location.hash.includes('projectId='), undefined, { timeout: 10_000 })
  const projectId = await win.evaluate(() => new URLSearchParams(window.location.hash.split('?')[1] || '').get('projectId'))
  console.log('  GUI hash=', await win.evaluate(() => window.location.hash))
  check(Boolean(projectId), 'GUI 打开隔离项目')
  await win.waitForTimeout(5_000)

  // This protocol fixture does not certify a real provider key. Persist its
  // synthetic key inside the same GUI process that owns safeStorage, using the
  // catalog writer used by Settings. An unverified key is usable as-is, so there
  // is no separate publish step.
  await gui.app.evaluate(async (_electron, root) => {
    // app.evaluate 里 require 与动态 import() 都不可用，只有 mainModule 上挂着的那一份能用。
    const require = process.mainModule.require.bind(process.mainModule)
    const { upsertModelCatalogVendorApiKey } = require(`${root}/dist-electron/catalog/catalogStore.js`)
    upsertModelCatalogVendorApiKey('apimart', { apiKey: 'mcp-l2-loopback-key', enabled: true })
  }, process.cwd())

  mcp = spawnMcpStdioClient({
    ...dirs, tracePath: trace('C7-C12'), captureStderr: true,
    clientInfo: { name: 'Codex MCP L2', version: 'e2e' }, capabilities: {},
    ...(mcpRuntime ? { runtime: mcpRuntime } : {}),
    env: {
      NOMI_APP_NAME: 'nomi',
      NOMI_E2E_PRODUCTION_FIXTURE: '1',
      NOMI_E2E_FIXTURE_BASE_URL: provider.origin,
      NOMI_E2E_FIXTURE_API_KEY: 'mcp-l2-loopback-key',
    }, syntheticCredentialStorage: true,
  })
  const initialized = await mcp.initialize()
  check(Boolean(initialized?.result), 'C7 initialize 成功')
  const projects = await call(mcp, 'nomi_read', { target: 'projects' })
  const projectsData = resultTextJson(projects)
  console.log('  C7 projects payload=', JSON.stringify({ text: parseToolResult(projects).text, structured: projects.structuredContent }))
  const listedProjects = projectsData.projects || resultData(projects).projects || []
  const listed = listedProjects.find((item) => item.id === projectId) || listedProjects[0]
  check(Boolean(listed?.id), 'C7 nomi_read(projects) 返回当前项目')
  const createdForSession = await call(mcp, 'nomi_project_create', { name: 'C7-C12 real journey' })
  const createdData = resultTextJson(createdForSession)
  const journeyProjectId = createdData.id || resultData(createdForSession).id
  const projectSelectionHandle = createdData.projectSelectionHandle || resultData(createdForSession).projectSelectionHandle
  check(Boolean(journeyProjectId && projectSelectionHandle), 'C7 项目选择句柄来自真实 project_create')
  await win.evaluate((id) => { window.location.hash = `#/studio?projectId=${id}` }, journeyProjectId)
  await win.waitForFunction((id) => window.location.hash.includes(`projectId=${id}`), journeyProjectId, { timeout: 10_000 })
  const opened = await call(mcp, 'nomi_session_open', { projectSelectionHandle })
  const openedData = resultTextJson(opened)
  const leaseHandle = openedData.leaseHandle || resultData(opened).leaseHandle
  check(typeof leaseHandle === 'string' && leaseHandle.length > 20, 'C7 session/open 返回可用 leaseHandle')

  // C7-T14: the Agent handles provider variance, while Nomi owns only the
  // secure credential handoff, proposal persistence gate, and paid two-phase.
  const integrationStarted = await call(mcp, 'nomi_model_setup', {
    action: 'connect_provider',
    name: 'C7 relay proposal',
    suggestedBaseUrl: provider.origin,
    docs: `${provider.origin}/docs`,
  })
  const integrationStartData = resultTextJson(integrationStarted)
  const integrationSessionId = integrationStartData.setupId || resultData(integrationStarted).setupId
  // 句柄拿不到就当场说清楚——传一个 undefined 下去只会在三跳之后以
  // 「integration_session_not_found」的形式冒出来，那时已经看不出是哪一步丢的。
  check(typeof integrationSessionId === 'string' && integrationSessionId.length > 0,
    'C7 T14 connect_provider 返回可用的 setupId', JSON.stringify(integrationStartData).slice(0, 200))
  // 2026-09-18（#754）：贴 key 页由上面那一跳打开，不再有第二个动词。
  check(integrationStartData.state?.stage === 'needs_credential', 'C7 T14 connect_provider 只打开 Nomi 安全页')
  // connect_provider 还有一个 GUI 副作用：把 Nomi 叫到前台并停在「设置 → 模型 → 添加一个 AI 模型」，
  // 供应商名从持久 handoff 还原。这是 PR #528 要证明的那件事，所以在这里正面断言它，
  // 而不是让它以「后面某个点击被模态挡住」的形式暴露出来。
  const settingsOverlay = win.locator('[data-settings-overlay="true"]')
  await expectVisible(settingsOverlay, 'C7 T14 open_credentials 把设置对话框带到前台')
  const addModelPage = settingsOverlay.locator('[data-model-settings-page="add"]')
  await expectVisible(addModelPage, 'C7 T14 设置停在「添加一个 AI 模型」页')
  const providerNameInput = settingsOverlay.getByPlaceholder(text('modelSetup.vendorNamePlaceholder'))
  await expectVisible(providerNameInput, 'C7 T14 添加页带供应商名输入框')
  check(await providerNameInput.inputValue() === 'C7 relay proposal', 'C7 T14 供应商名从持久 handoff 预填')
  // 关掉的方式必须是用户手上真有的那两个（Escape / 关闭钮），不是 force click 绕过 aria-modal。
  // 模型页是抽屉里的下钻页：第一下 Escape 退回模型首页，第二下才关整个对话框——两级都断言，
  // 「Escape 能关设置」这条无障碍基本项因此是被证明的，不是被假设的。
  await win.keyboard.press('Escape')
  await expectHidden(addModelPage, 'C7 T14 Escape 从添加页退回模型首页')
  await win.keyboard.press('Escape')
  await expectHidden(settingsOverlay, 'C7 T14 再按一次 Escape 关闭设置对话框')
  const credentialSaved = await win.evaluate(async (id) => {
    const onboarding = window.nomiDesktop?.onboarding
    const current = await onboarding?.integrationSessionGet?.(id)
    const saved = await onboarding?.integrationSessionSaveCredential?.({ sessionId: id, expectedRevision: Number(current?.revision), apiKey: 'mcp-l2-proposal-key' })
    if (saved?.credentialStatus !== 'ready') throw new Error('T14 fixture credential was not saved')
    const handoffs = await onboarding?.integrationHandoffList?.() || []
    return { queued: handoffs.filter((item) => item.sessionId === id && item.target === 'credential').length }
  }, integrationSessionId)
  // 密钥落地后，那条持久「去填 key」请求必须由写它的那层收走。留着它 = 用户下次打开设置→模型
  // 又被拽回一个已经接好的供应商的添加页（走查里这条 fixture 原本自己 ack 掉，把这个缺口盖住了）。
  check(credentialSaved.queued === 0, 'C7 T14 密钥落地后持久凭据 handoff 被收走')
  // 2026-09-21：交卡不再走会话，卡**自带 `provider` 块**（地址 + 鉴权放法），连接 id 由 baseUrl 派生。
  // 但用户刚才把 key 存进去的是**这一条已经存在的连接**，所以卡上要带它的 `vendorKey` —— 不带就会
  // 另派生一个 id，登记成第二条没有 key 的连接，而用户以为自己已经填过了。
  // 连接 id 从真实目录读，不从 baseUrl 反推：反推等于在测试里重写一遍生产的派生规则。
  const declaredVendorKey = await win.evaluate(async (origin) => {
    const vendors = await window.nomiDesktop?.modelCatalog?.listVendors?.() || []
    const hit = vendors.find((vendor) => String(vendor.baseUrlHint || '').startsWith(origin))
    return hit ? hit.key : JSON.stringify(vendors.map((vendor) => [vendor.key, vendor.baseUrlHint])).slice(0, 300)
  }, provider.origin)
  check(typeof declaredVendorKey === 'string' && declaredVendorKey.length > 0,
    'C7 T14 存完 key 之后目录里有这条连接', String(declaredVendorKey))
  // 2026-09-21：交卡**不再带 `setupId`**。那一格随「先开会话、再交卡」的顺序墙一起删了
  // （`submit_declaration` 现在是无前置的整份覆盖），留着它会被 `.strict()` 当场按「多了一个字段」
  // 打回——于是下面那条「打回原因要落到具体字段上」断言的就不再是我们想判的那个字段。
  // 先正面钉住这条新契约，再走真正的用例。
  const staleShaped = await mcp.callTool('nomi_model_setup', {
    action: 'submit_declaration',
    setupId: integrationSessionId,
    declaration: JSON.stringify({ sources: [], assetIngestion: { strategy: 'none' }, models: [] }),
  })
  check(staleShaped.isError || resultTextJson(staleShaped)?.ok === false,
    'C7 T14 旧形状（带 setupId）交卡被拒', parseToolResult(staleShaped).text.slice(0, 160))

  // 一张**写坏的**卡：字段级打回，并且带着卡上自己声明的出处（不是我们猜的那条）。
  const rejectedProposal = await mcp.callTool('nomi_model_setup', {
    action: 'submit_declaration',
    vendorKey: declaredVendorKey,
    declaration: JSON.stringify({
      provider: { baseUrl: provider.origin, authType: 'bearer', authHeader: 'Authorization' },
      sources: [{ url: `${provider.origin}/docs`, evidence: 'POST /images' }],
      assetIngestion: { strategy: 'none', sourceUrl: `${provider.origin}/docs` },
      models: [{
        modelKey: 'relay-image',
        labelZh: 'Relay Image',
        kind: 'image',
        // 声明成异步却不给 query —— 这是「我们缺一条 query」，不是用户填错了。
        modes: [{
          taskKind: 'text_to_image',
          delivery: 'asynchronous',
          create: { method: 'POST', path: '/images', body: { prompt: '{{request.prompt}}' }, response_mapping: { image_url: 'data.0.url' } },
          sourceUrls: [`${provider.origin}/docs`],
        }],
      }],
    }),
  })
  const rejectedText = parseToolResult(rejectedProposal).text
  check(rejectedProposal.isError || resultTextJson(rejectedProposal)?.ok === false,
    'C7 T14 写坏的声明卡被打回', rejectedText.slice(0, 160))
  check(/query|asynchronous|declaration/i.test(rejectedText), 'C7 T14 打回原因落到具体字段上', rejectedText.slice(0, 160))

  const proposed = await call(mcp, 'nomi_model_setup', {
    action: 'submit_declaration',
    vendorKey: declaredVendorKey,
    declaration: JSON.stringify({
      provider: { baseUrl: provider.origin, authType: 'bearer', authHeader: 'Authorization' },
      sources: [{ url: `${provider.origin}/docs`, evidence: 'POST /images returns data[0].url' }],
      assetIngestion: { strategy: 'none', sourceUrl: `${provider.origin}/docs` },
      models: [{
        modelKey: 'relay-image',
        labelZh: 'Relay Image',
        kind: 'image',
        modes: [{
          taskKind: 'text_to_image',
          create: { method: 'POST', path: '/images', body: { prompt: '{{request.prompt}}' }, response_mapping: { image_url: 'data.0.url' } },
          sourceUrls: [`${provider.origin}/docs`],
        }],
      }],
    }),
  })
  const proposedData = resultTextJson(proposed)
  check(proposedData.ok === true, 'C7 T14 合格的声明卡一跳过校验 + 自检 + 登记', JSON.stringify(proposedData).slice(0, 200))
  // 自检过了也消不掉这一条：只有用户真跑一次才能。
  check((proposedData.unverified || []).some((entry) => entry.claim === 'model_produces_output'),
    'C7 T14 信封仍把 model_produces_output 标为无证据')
  // 接模型没有付费验证，所以 propose 与 start 之间没有 confirm 这一跳（2026-09-12 拍板）。
  // 仍然要证的是「这一跳不会花钱」：自检跑完，供应商的付费生成端点一次都没被碰过。
  // 2026-09-18（#754）：`expectedRevision` 不再是模型入参（会话指纹由执行层现读现填），
  // 所以这里不再有「陈旧 revision 被拒」这一条。换成新面自己的那条撤不回闸：
  // 删除必须带 `nomi_read target=models` 给的指纹，不符就什么都不删。
  const staleDelete = await mcp.callTool('nomi_remove_provider', { target: 'connection', vendorKey: 'apimart', ifUnchanged: 'models-000000000000' })
  check(staleDelete.isError === true && resultTextJson(staleDelete)?.code === 'stale_fingerprint',
    'C7 T14 陈旧指纹的删除返回 MCP 执行错误', JSON.stringify(staleDelete))
  const readFingerprint = async () => resultData(await call(mcp, 'nomi_read', { target: 'models' })).fingerprint
  const beforeRemoval = await readFingerprint()
  check(typeof beforeRemoval === 'string' && beforeRemoval.length > 0, 'C7 T14 从实际目录读到指纹')
  // 这个 MCP 客户端没有表单能力。删除必须等待 Nomi 自己的确认框。
  const proposal = { target: 'models', vendorKey: declaredVendorKey, modelKeys: ['relay-image'], ifUnchanged: beforeRemoval }
  const removalCard = win.locator('[data-confirm-dialog-surface="confirm"]')
  const readRelay = () => win.evaluate(async vendorKey => {
    const catalog = window.nomiDesktop.modelCatalog
    const vendor = (await catalog.listVendors()).find(row => row.key === vendorKey)
    const models = await catalog.listModels({ vendorKey })
    return { keySaved: vendor?.credentialMaterialSaved === true, present: models.some(row => row.modelKey === 'relay-image') }
  }, declaredVendorKey)
  const decline = mcp.callTool('nomi_remove_provider', proposal)
  await expectVisible(removalCard, 'C7 T14 Nomi 弹出模型删除确认框')
  check((await removalCard.innerText()).includes('relay-image'), 'C7 T14 确认框列出目标模型')
  assert.deepEqual(await readRelay(), { keySaved: true, present: true })
  await takeScreenshot(win, 'C7-provider-removal-' + locale)
  await removalCard.locator('[data-confirm-dialog-cancel="true"]').click()
  const refused = await decline
  check(refused.isError === true && resultTextJson(refused)?.code === 'declined', 'C7 T14 取消后报告未删除')
  await expectHidden(removalCard, 'C7 T14 取消后关闭确认框')
  check(await readFingerprint() === beforeRemoval, 'C7 T14 取消后模型目录仍然完整')
  const approve = mcp.callTool('nomi_remove_provider', proposal)
  await expectVisible(removalCard, 'C7 T14 新请求须重新确认')
  assert.deepEqual(await readRelay(), { keySaved: true, present: true })
  await removalCard.locator('[data-confirm-dialog-confirm="true"]').click()
  const removed = resultTextJson(await approve)
  check(removed.ok === true && removed.nextAction?.kind === 'none', 'C7 T14 点击后才完成删除')
  await expectHidden(removalCard, 'C7 T14 完成后关闭确认框')
  assert.deepEqual(await readRelay(), { keySaved: true, present: false })
  check(await readFingerprint() !== beforeRemoval, 'C7 T14 重新读取时已更新目录指纹')
  check(provider.hits.filter((hit) => /^\/v1\/(images|videos)\/generations$/.test(hit.url || '')).length === 0, 'C7 T14 自检不提交供应商付费任务')
  const proxyOff = await call(mcp, 'nomi_model_setup', { action: 'connect_provider', vendorKey: 'apimart', proxyEnabled: false })
  check(resultTextJson(proxyOff).ok === true, 'C7 代理开关并进 connect_provider（同格合并，不再另开一个管理工具）')

  const fourNodes = [0, 1, 2, 3].map((index) => ({ clientId: `c8-shot-${index + 1}`, kind: 'shot', title: `镜头 ${index + 1}`, prompt: `湖边纸船镜头 ${index + 1}`, position: { x: index * 380, y: 0 } }))
  declinedClient = spawnMcpStdioClient({ ...dirs, tracePath: trace('C8-decline'), capabilities: { elicitation: {} }, elicitationAction: 'decline', syntheticCredentialStorage: true, runtime: mcpRuntime, env: { NOMI_APP_NAME: 'nomi' } })
  await declinedClient.initialize()
  const c8Project = await call(declinedClient, 'nomi_project_create', { name: 'C8 four-shot confirmation' })
  const c8ProjectData = resultTextJson(c8Project)
  const c8ProjectId = c8ProjectData.id || resultData(c8Project).id
  const c8ProjectSelectionHandle = c8ProjectData.projectSelectionHandle || resultData(c8Project).projectSelectionHandle
  check(Boolean(c8ProjectId && c8ProjectSelectionHandle), 'C8 项目选择句柄来自独立 project_create')
  await win.evaluate((id) => { window.location.hash = `#/studio?projectId=${id}` }, c8ProjectId)
  await win.waitForFunction((id) => window.location.hash.includes(`projectId=${id}`), c8ProjectId, { timeout: 10_000 })
  const c8DeclinedSession = await call(declinedClient, 'nomi_session_open', { projectSelectionHandle: c8ProjectSelectionHandle })
  const c8DeclinedSessionData = resultTextJson(c8DeclinedSession)
  const c8DeclinedLease = c8DeclinedSessionData.leaseHandle || resultData(c8DeclinedSession).leaseHandle
  const declined = await call(declinedClient, 'nomi_canvas_edit', { projectId: c8ProjectId, leaseHandle: c8DeclinedLease, operation: 'create_canvas_nodes', summary: '在画布落下四镜方案', nodes: fourNodes })
  const declinedData = resultTextJson(declined)
  console.log('  C8 decline payload=', JSON.stringify({ elicitationCount: declinedClient.elicitationCount(), text: parseToolResult(declined).text, structured: declined.structuredContent }))
  check(declinedData.cancelled === true && declinedData.reason === 'declined', 'C8 elicitation decline 返回 typed reason=declined')
  await declinedClient.terminate()
  declinedClient = null

  landedClient = spawnMcpStdioClient({ ...dirs, tracePath: trace('C8-land'), capabilities: {}, syntheticCredentialStorage: true, runtime: mcpRuntime, env: { NOMI_APP_NAME: 'nomi' } })
  await landedClient.initialize()
  const landedProject = await call(landedClient, 'nomi_project_create', { name: 'C8 four-shot landed' })
  const landedProjectData = resultTextJson(landedProject)
  const landedProjectId = landedProjectData.id || resultData(landedProject).id
  const landedProjectSelectionHandle = landedProjectData.projectSelectionHandle || resultData(landedProject).projectSelectionHandle
  check(Boolean(landedProjectId && landedProjectSelectionHandle), 'C8 落地项目选择句柄来自独立 project_create')
  await win.evaluate((id) => { window.location.hash = `#/studio?projectId=${id}` }, landedProjectId)
  await win.waitForFunction((id) => window.location.hash.includes(`projectId=${id}`), landedProjectId, { timeout: 10_000 })
  const c8LandedSession = await call(landedClient, 'nomi_session_open', { projectSelectionHandle: landedProjectSelectionHandle })
  const c8LandedSessionData = resultTextJson(c8LandedSession)
  const c8LandedLease = c8LandedSessionData.leaseHandle || resultData(c8LandedSession).leaseHandle
  const addPromise = landedClient.callTool('nomi_canvas_edit', { projectId: landedProjectId, leaseHandle: c8LandedLease, operation: 'create_canvas_nodes', summary: '在画布落下四镜方案', nodes: fourNodes })
  const planCard = win.getByRole('dialog', { name: text('runtime.capability.planTitle'), exact: true })
  await planCard.waitFor({ timeout: 20_000 })
  await takeScreenshot(win, 'C8-four-shots-landed')
  await planCard.locator('[data-spend-confirm-action="confirm"]').click()
  const landed = await addPromise
  const landedData = resultTextJson(landed)
  const nodeIds = landedData.affectedNodeIds || landedData.ids || landedData.nodeIds || resultData(landed).affectedNodeIds || []
  check(Array.isArray(nodeIds) && nodeIds.length === 4, 'C8 方案确认后四镜真实落画布')

  // C8 改一镜时方式名写错一次：外部助手读到的得是哪一格、能选哪几个，照着读到的选一个就改成，并且存进项目。
  const c8Edit = (args) => landedClient.callTool('nomi_canvas_edit', { projectId: landedProjectId, leaseHandle: c8LandedLease, ...args })
  const c8SetMode = (modeId) => c8Edit({ operation: 'patch_shots', select: { kind: 'indexes', indexes: [1] }, patch: { modeId } })
  const c8SavedModeIs = (modeId) => win.waitForFunction(({ id, wanted }) =>
    Object.values(window.nomiDesktop.projects.read(id)?.payload?.storyboardDesignsByDocumentId ?? {}).flat()
      .some((design) => design.plan?.shots?.[0]?.modeId === wanted), { id: landedProjectId, wanted: modeId }, { timeout: stationTimeout() })
  const c8Context = resultTextJson(await call(landedClient, 'nomi_read', { target: 'generation_context', projectId: landedProjectId, leaseHandle: c8LandedLease }))
  const c8Model = (c8Context.videoModels || []).find((model) => model.providerId === 'apimart' && model.modes.length > 1)
  check(Boolean(c8Model), 'C8 有一个能选两种以上方式的视频模型')
  const c8Modes = c8Model.modes.map((item) => item.id)
  const c8Planned = await c8Edit({
    operation: 'propose_storyboard_plan', title: '湖边纸船', anchors: [],
    shots: [{ index: 1, shotKind: 'video', durationSec: 5, anchorIds: [], prompt: '纸船慢慢漂远', modelKey: c8Model.modelId, modelVendor: c8Model.providerId, modeId: c8Modes[0] }],
  })
  check(!c8Planned?.isError, `C8 外部助手写好一镜的分镜${c8Planned?.isError ? `：${parseToolResult(c8Planned).text}` : ''}`)
  await c8SavedModeIs(c8Modes[0])
  const c8Refused = await c8SetMode('magic-mode')
  const c8Reason = parseToolResult(c8Refused).text
  console.log('  C8 wrong mode reply=', c8Reason)
  const c8Offered = c8Modes.filter((id) => id !== c8Modes[0] && c8Reason.includes(id))
  check(c8Refused?.isError === true && c8Reason.includes('shots.0.modeId') && c8Offered.length > 0, 'C8 方式名写错：读得到是哪一格、能选哪几个')
  const c8Fixed = await c8SetMode(c8Offered[0])
  check(!c8Fixed?.isError, `C8 照着读到的选一个，第二次就改成${c8Fixed?.isError ? `：${parseToolResult(c8Fixed).text}` : ''}`)
  await c8SavedModeIs(c8Offered[0])
  check(true, 'C8 改好的方式存进了项目')
  await landedClient.terminate()
  landedClient = null

  const c9ProjectResult = await call(mcp, 'nomi_project_create', { name: 'C9 semantic four-shot generation' })
  const c9ProjectData = resultTextJson(c9ProjectResult)
  const c9ProjectId = c9ProjectData.id || resultData(c9ProjectResult).id
  const c9SelectionHandle = c9ProjectData.projectSelectionHandle || resultData(c9ProjectResult).projectSelectionHandle
  check(Boolean(c9ProjectId && c9SelectionHandle), 'C9 项目选择句柄来自真实 project_create')
  await win.evaluate((id) => { window.location.hash = `#/studio?projectId=${id}` }, c9ProjectId)
  await win.waitForFunction((id) => window.location.hash.includes(`projectId=${id}`), c9ProjectId, { timeout: 10_000 })
  await win.getByText('C9 semantic four-shot generation', { exact: true }).waitFor({ timeout: 20_000 })
  const c9Session = await call(mcp, 'nomi_session_open', { projectSelectionHandle: c9SelectionHandle })
  const c9SessionData = resultTextJson(c9Session)
  const c9Lease = c9SessionData.leaseHandle || resultData(c9Session).leaseHandle
  check(typeof c9Lease === 'string' && c9Lease.length > 20, 'C9 session/open 返回生成 lease')

  const generationContextResult = await call(mcp, 'nomi_read', { target: 'generation_context', projectId: c9ProjectId, leaseHandle: c9Lease })
  const generationContext = resultTextJson(generationContextResult)
  const videoModel = (generationContext.videoModels || resultData(generationContextResult).videoModels || []).find((model) => model.providerId === 'apimart')
  check(Boolean(videoModel?.modelId), 'C9 generation_context 返回假供应商视频模型')
  const importedReference = await call(mcp, 'nomi_asset_import', { projectId: c9ProjectId, leaseHandle: c9Lease, path: provider.referencePath, title: 'C9 reference' })
  const importedData = resultTextJson(importedReference)
  console.log('  C9 imported reference payload=', JSON.stringify({ text: parseToolResult(importedReference).text, structured: importedReference.structuredContent }))
  const referenceAssetId = importedData.assetId || resultData(importedReference).assetId
  check(typeof referenceAssetId === 'string' && referenceAssetId.length > 0, 'C9 参考媒体经 nomi_asset_import 进入项目')
  const reference = {
    assetId: referenceAssetId,
    kind: 'image',
    role: 'character',
    version: Number(importedData.version || resultData(importedReference).version || 1),
    contentHash: importedData.contentHash || resultData(importedReference).contentHash,
  }
  const mode = (videoModel.modes || []).find((item) => item.transportTaskKind === 'image_to_video')
  const c9Shots = [0, 1, 2, 3].map((index) => ({
    shotId: `c9-shot-${index + 1}`,
    role: 'shot',
    included: true,
    candidate: {
      candidateId: `c9-candidate-${index + 1}`,
      revision: 1,
      moduleId: 'generation.single-shot',
      providerId: videoModel.providerId,
      modelId: videoModel.modelId,
      ...(videoModel.variants?.[0]?.id ? { variantId: videoModel.variants[0].id } : {}),
      mode: 'image_to_video',
      ...(mode?.id ? { modeId: mode.id } : {}),
      prompt: `湖边纸船连续镜头 ${index + 1}`,
      parameters: {},
      references: [reference],
    },
  }))
  const planned = await call(mcp, 'nomi_operation_plan', { projectId: c9ProjectId, leaseHandle: c9Lease, shots: c9Shots })
  const plannedData = resultTextJson(planned)
  let operationId = plannedData.operation?.operationId || resultData(planned).operation?.operationId
  check(typeof operationId === 'string' && operationId.length > 0, 'C9 operation_plan 创建四镜草稿')
  const preview = await call(mcp, 'nomi_operation_preview', { projectId: c9ProjectId, leaseHandle: c9Lease, operationId })
  const previewData = resultTextJson(preview)
  check(previewData.pricing?.shots?.length === 4 || previewData.pricing?.total?.unknownShotCount !== undefined, 'C9 operation_preview 返回四镜定价投影')
  // C9 (ACP S1 / D2 Step 3): nomi_operation_gate(phase='request') is non-blocking.
  // It lands draft nodes + edges, opens the unified PendingSpendConfirm card in the agent panel,
  // and returns immediately with operationId + nextAction='await_user'.
  const spendCard = win.locator(`${CANVAS_PANEL} ${APPROVAL_CARD}[data-kind="spend"]`)
  const offerRows = win.locator(`${CANVAS_PANEL} [data-v4-block="generation-receipt-pointers"][data-offer-open="true"] [data-node-pointer-row]`)
  const spendConfirm = spendCard.locator(INTERVENTION_CONFIRM)
  await switchWorkspace(win, 'generation', 'C9 切到生成画布工作区')
  await ensureAgentPanelOpen(win, 'C9 展开常驻 Agent 面板')

  // Leg 1 (cancel while open): immediate return -> draft nodes + spend card + 4 offer rows -> cancel closes card with 0 spend.
  const stoppedOperationId = operationId
  const stoppedGate = await call(mcp, 'nomi_operation_gate', { projectId: c9ProjectId, leaseHandle: c9Lease, operationId: stoppedOperationId, phase: 'request' })
  const stoppedGateData = resultTextJson(stoppedGate)
  check(!stoppedGate?.isError && stoppedGateData.nextAction === 'await_user', 'C9 Leg 1 gate 立即返回 nextAction=await_user（非阻塞）')
  check(stoppedGateData.canvasLanding?.state === 'placed', 'C9 Leg 1 草稿节点已落画布')
  const cardProof = await proveProbe(spendCard, 'C9 Leg 1 统一付费确认卡出现在 Agent 面板', stationTimeout())
  await expectVisible(offerRows.nth(3), 'C9 Leg 1 对话区列出四镜指向行')
  check(await offerRows.count() === 4, 'C9 Leg 1 付费确认卡展示全部 4 镜')
  await takeScreenshot(win, 'C9-generation-gate-stale')
  const cancelledWhileOpen = await call(mcp, 'nomi_operation_cancel', { projectId: c9ProjectId, leaseHandle: c9Lease, operationId: stoppedOperationId })
  const cancelledWhileOpenData = resultTextJson(cancelledWhileOpen)
  check((cancelledWhileOpenData.operation || resultData(cancelledWhileOpen).operation)?.state === 'cancelled', 'C9 卡开着时取消这次操作，计划不再可提交')
  await expectAbsent(spendCard, { provenBy: cardProof, message: 'C9 Leg 1 取消后统一付费确认卡收起' })
  check(provider.hits.filter((hit) => /^\/v1\/(images|videos)\/generations$/.test(hit.url || '')).length === 0, 'C9 已取消的那道门：一步都不碰供应商')

  // Leg 2 (save-while-open + confirm -> canvas execution):
  const retryPlanned = await call(mcp, 'nomi_operation_plan', { projectId: c9ProjectId, leaseHandle: c9Lease, shots: c9Shots })
  const retryPlannedData = resultTextJson(retryPlanned)
  operationId = retryPlannedData.operation?.operationId || resultData(retryPlanned).operation?.operationId
  check(typeof operationId === 'string' && operationId.length > 0 && operationId !== stoppedOperationId, 'C9 取消后重新创建四镜 operation')
  const retryPreview = await call(mcp, 'nomi_operation_preview', { projectId: c9ProjectId, leaseHandle: c9Lease, operationId })
  const retryPreviewData = resultTextJson(retryPreview)
  check(retryPreviewData.pricing?.shots?.length === 4 || retryPreviewData.pricing?.total?.unknownShotCount !== undefined, 'C9 确认前重新生成四镜定价投影')
  const retryGate = await call(mcp, 'nomi_operation_gate', { projectId: c9ProjectId, leaseHandle: c9Lease, operationId, phase: 'request' })
  const retryGateData = resultTextJson(retryGate)
  check(!retryGate?.isError && retryGateData.nextAction === 'await_user', 'C9 Leg 2 gate 立即返回 nextAction=await_user（非阻塞）')
  check(retryGateData.canvasLanding?.state === 'placed', 'C9 Leg 2 草稿节点已落画布')
  await expectVisible(spendCard, 'C9 Leg 2 统一付费确认卡出现')
  await takeScreenshot(win, 'C9-generation-gate-reconfirm')
  // projects.save 是 App 自己的异步保存锁路径（manifest 锁收据落地才 resolve），和渲染层自动保存是同一扇门。
  const savedWhileOpen = await win.evaluate(async (id) => {
    const projects = window.nomiDesktop?.projects
    const current = await projects?.readAsync?.(id)
    if (!projects?.save || !current) throw new Error('C9 save-while-open probe could not read the isolated project')
    const { revision: before, name: expectedName, immutableProjectUuid, projectGeneration } = current
    const renameId = globalThis.crypto.randomUUID()
    const nextName = `${expectedName} saved while confirming`
    const receipt = await projects.save(id, {
      kind: 'rename', expectedName, nextName, operationId: renameId, expectedRootPath: current.lastKnownRootPath,
      expectedBinding: { projectId: id, immutableProjectUuid, projectGeneration },
    })
    return { before, renameId, expectedName, nextName, receipt }
  }, c9ProjectId)
  const savedReceipt = unwrapIpcResult(savedWhileOpen.receipt, 'nomi:projects:save-async')
  check(savedReceipt?.kind === 'rename' && savedReceipt.id === c9ProjectId && savedReceipt.operationId === savedWhileOpen.renameId &&
    savedReceipt.parentRevision === savedWhileOpen.before && savedReceipt.previousName === savedWhileOpen.expectedName &&
    savedReceipt.name === savedWhileOpen.nextName && !savedReceipt.registrationPending, 'C9 确认期间收到本次改名的完整回执')
  check(Number.isInteger(savedWhileOpen.before) && Number(savedReceipt?.revision) === savedWhileOpen.before + 1, 'C9 卡开着时项目真实保存一次，revision +1')
  await spendConfirm.click()

  // C9b (ACP S1 parity): elicitation-capable client ALSO returns immediately with nextAction='await_user',
  // elicitationCount() === 0, and 0 unapproved provider hits.
  c9bClient = spawnMcpStdioClient({
    ...dirs, tracePath: trace('C9b-elicitation'), captureStderr: true,
    capabilities: { elicitation: {} }, elicitationAction: 'accept', syntheticCredentialStorage: true,
    runtime: mcpRuntime,
    env: {
      NOMI_APP_NAME: 'nomi',
      NOMI_E2E_PRODUCTION_FIXTURE: '1',
      NOMI_E2E_FIXTURE_BASE_URL: provider.origin,
      NOMI_E2E_FIXTURE_API_KEY: 'mcp-l2-loopback-key',
    },
  })
  await c9bClient.initialize()
  const c9bElicitProject = await call(c9bClient, 'nomi_project_create', { name: 'C9b elicitation isolated project' })
  const c9bElicitProjectData = resultTextJson(c9bElicitProject)
  const c9bElicitProjectId = c9bElicitProjectData.id || resultData(c9bElicitProject).id
  const c9bElicitSelectionHandle = c9bElicitProjectData.projectSelectionHandle || resultData(c9bElicitProject).projectSelectionHandle
  check(Boolean(c9bElicitProjectId && c9bElicitSelectionHandle), 'C9b elicitation 项目选择句柄来自同一连接 project_create')
  const c9bElicitSession = await call(c9bClient, 'nomi_session_open', { projectSelectionHandle: c9bElicitSelectionHandle })
  const c9bElicitSessionData = resultTextJson(c9bElicitSession)
  const c9bElicitLease = c9bElicitSessionData.leaseHandle || resultData(c9bElicitSession).leaseHandle
  check(typeof c9bElicitLease === 'string' && c9bElicitLease.length > 20, 'C9b elicitation 客户端 session/open 成功')
  const c9bElicitImportedReference = await call(c9bClient, 'nomi_asset_import', { projectId: c9bElicitProjectId, leaseHandle: c9bElicitLease, path: provider.referencePath, title: 'C9b reference' })
  const c9bElicitImportedData = resultTextJson(c9bElicitImportedReference)
  const c9bElicitReference = {
    assetId: c9bElicitImportedData.assetId || resultData(c9bElicitImportedReference).assetId,
    kind: 'image', role: 'character',
    version: Number(c9bElicitImportedData.version || resultData(c9bElicitImportedReference).version || 1),
    contentHash: c9bElicitImportedData.contentHash || resultData(c9bElicitImportedReference).contentHash,
  }
  const c9bElicitShots = [0, 1].map((index) => ({
    shotId: `c9b-elicit-shot-${index + 1}`, role: 'shot', included: true,
    candidate: {
      candidateId: `c9b-elicit-candidate-${index + 1}`, revision: 1, moduleId: 'generation.single-shot',
      providerId: videoModel.providerId, modelId: videoModel.modelId,
      ...(videoModel.variants?.[0]?.id ? { variantId: videoModel.variants[0].id } : {}),
      mode: 'image_to_video', ...(mode?.id ? { modeId: mode.id } : {}),
      prompt: `C9b elicitation 路径 ${index + 1}`, parameters: {}, references: [c9bElicitReference],
    },
  }))
  const c9bElicitPlanned = await call(c9bClient, 'nomi_operation_plan', { projectId: c9bElicitProjectId, leaseHandle: c9bElicitLease, shots: c9bElicitShots })
  const c9bElicitPlannedData = resultTextJson(c9bElicitPlanned)
  const c9bElicitOperationId = c9bElicitPlannedData.operation?.operationId || resultData(c9bElicitPlanned).operation?.operationId
  check(typeof c9bElicitOperationId === 'string' && c9bElicitOperationId.length > 0, 'C9b elicitation 客户端 operation_plan 成功')
  await call(c9bClient, 'nomi_operation_preview', { projectId: c9bElicitProjectId, leaseHandle: c9bElicitLease, operationId: c9bElicitOperationId })
  const hitsBeforeC9b = provider.hits.filter((hit) => /^\/v1\/(images|videos)\/generations$/.test(hit.url || '')).length
  const c9bGateResult = await c9bClient.callTool('nomi_operation_gate', { projectId: c9bElicitProjectId, leaseHandle: c9bElicitLease, operationId: c9bElicitOperationId, phase: 'request' }, { timeoutMs: 30_000 })
  const c9bOutcome = resultTextJson(c9bGateResult)
  console.log('  C9b gate result=', JSON.stringify({
    isError: c9bGateResult?.isError,
    elicitationCount: c9bClient.elicitationCount(),
    nextAction: c9bOutcome?.nextAction,
  }))
  check(c9bGateResult?.isError !== true && c9bOutcome?.nextAction === 'await_user', 'C9b ① elicitation 客户端也立即返回 nextAction=await_user（非阻塞）')
  check(c9bClient.elicitationCount() === 0, 'C9b ② elicitationCount === 0：不再走旧阻塞 elicitation')
  check(provider.hits.filter((hit) => /^\/v1\/(images|videos)\/generations$/.test(hit.url || '')).length === hitsBeforeC9b, 'C9b ③ 未经确认 0 次额外供应商提交')
  await call(c9bClient, 'nomi_operation_cancel', { projectId: c9bElicitProjectId, leaseHandle: c9bElicitLease, operationId: c9bElicitOperationId })
  await takeScreenshot(win, 'C9b-elicitation-nonblocking')
  await c9bClient.terminate()
  c9bClient = null
  // Poll the D2 Step 3 operation read until all 4 handed-over canvas Runs settle and complete
  // BEFORE snapshotting providerSubmissionsBeforeC10 so async submissions cannot race C10.
  let c9ObservedOperation = null
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const readOp = await call(mcp, 'nomi_read', { target: 'operation', projectId: c9ProjectId, leaseHandle: c9Lease, operationId })
    c9ObservedOperation = resultTextJson(readOp)
    if (c9ObservedOperation?.executionState === 'succeeded' || c9ObservedOperation?.executionState === 'needs_attention') break
    await new Promise((resolve) => setTimeout(resolve, 1_000))
  }
  console.log('  C9 final operation=', JSON.stringify({ executionState: c9ObservedOperation?.executionState, nextAction: c9ObservedOperation?.nextAction }))
  check(c9ObservedOperation?.executionState === 'succeeded', 'C9 四镜经画布单节点提交全部完成（executionState=succeeded）')
  const latestHandOvers = new Map()
  for (const entry of c9ObservedOperation?.operation?.presentations?.at(-1)?.handOvers || []) {
    latestHandOvers.set(entry.shotId, entry)
  }
  const canvasRunIds = [...latestHandOvers.values()].map((entry) => entry.canvasRunId).filter((id) => typeof id === 'string' && id.length > 0)
  check(canvasRunIds.length === 4, 'C9 四镜交接记录各带唯一 canvasRunId')
  const providerSubmissionsBeforeC10 = provider.hits.filter((hit) => /^\/v1\/(images|videos)\/generations$/.test(hit.url || '')).length
  check(providerSubmissionsBeforeC10 === 4, `C9 四镜供应商提交恰好 4 次（无重复扣费，实测 ${providerSubmissionsBeforeC10}）`)

  // C10: while the same confirmed batch is still being observed, drop a second
  // real MCP client's stdin. This leaves its long-poll request in flight and
  // exercises the server's disconnect cancellation path without touching the
  // provider submission seam.
  c10Client = spawnMcpStdioClient({
    ...dirs, tracePath: trace('C10-disconnect'), captureStderr: true,
    capabilities: {}, syntheticCredentialStorage: true,
    runtime: mcpRuntime,
    env: {
      NOMI_APP_NAME: 'nomi',
      NOMI_E2E_PRODUCTION_FIXTURE: '1',
      NOMI_E2E_FIXTURE_BASE_URL: provider.origin,
      NOMI_E2E_FIXTURE_API_KEY: 'mcp-l2-loopback-key',
    },
  })
  await c10Client.initialize()
  const c10Project = await call(c10Client, 'nomi_project_create', { name: 'C10 disconnect recovery' })
  const c10ProjectData = resultTextJson(c10Project)
  const c10ProjectId = c10ProjectData.id || resultData(c10Project).id
  const c10SelectionHandle = c10ProjectData.projectSelectionHandle || resultData(c10Project).projectSelectionHandle
  check(Boolean(c10ProjectId && c10SelectionHandle), 'C10 独立断连项目选择句柄有效')
  const c10Session = await call(c10Client, 'nomi_session_open', { projectSelectionHandle: c10SelectionHandle })
  const c10SessionData = resultTextJson(c10Session)
  const c10Lease = c10SessionData.leaseHandle || resultData(c10Session).leaseHandle
  const c10RunResult = await call(c10Client, 'nomi_run_start', {
    projectId: c10ProjectId, leaseHandle: c10Lease,
    playbook: 'brand.promo',
    brief: { goal: '验证断连回收，不提交供应商任务' },
  })
  const c10RunData = resultTextJson(c10RunResult)
  const c10RunId = c10RunData.runId || resultData(c10RunResult).runId
  check(typeof c10Lease === 'string' && typeof c10RunId === 'string', 'C10 断连项目已建立可观察 Run')
  const c10InFlight = c10Client.callTool('nomi_read', {
    target: 'run_events', projectId: c10ProjectId, leaseHandle: c10Lease, runId: c10RunId, afterCursor: 999_999, waitMs: 25_000,
  }, { timeoutMs: 30_000 }).then(() => null, (error) => error)
  await new Promise((resolve) => setTimeout(resolve, 250))
  const c10Exit = await c10Client.disconnect()
  const c10Cancelled = await c10InFlight
  check(c10Exit?.code === 0, 'C10 stdin 断连后 stdio server 正常收口')
  check(c10Cancelled instanceof Error && /exited|cancel/i.test(c10Cancelled.message), 'C10 在飞 run_events 请求被断连取消')
  // stderr 是宿主协议面（stdout 整条给了 JSON-RPC）：连计数字段一起钉，只查事件名的话，
  // 一个「只落盘、stderr 静默」的回归照样能过。
  const c10DropLine = c10Client.stderrText().split('\n').find((line) => line.includes(MCP_CANCELLED_IN_FLIGHT_EVENT)) || ''
  check(/count=[1-9]\d*/.test(c10DropLine), 'C10 stderr 留下断连取消日志')
  check(provider.hits.filter((hit) => /^\/v1\/(images|videos)\/generations$/.test(hit.url || '')).length <= providerSubmissionsBeforeC10, 'C10 断连未新增供应商提交')
  c10Client = null

  const totalProviderSubmits = provider.hits.filter((hit) => /^\/v1\/(images|videos)\/generations$/.test(hit.url || '')).length
  check(totalProviderSubmits === providerSubmissionsBeforeC10, 'C10 对账后没有新增供应商提交或孤儿付费提交')

  // C11: inspect a completed single-shot canvas Run and its video artifact poster.
  const c11RunId = canvasRunIds[0]
  const c11Run = await call(mcp, 'nomi_read', { target: 'run', projectId: c9ProjectId, leaseHandle: c9Lease, runId: c11RunId })
  const c11RunData = resultTextJson(c11Run)
  const c11Artifacts = c11RunData.artifacts || resultData(c11Run).artifacts || []
  const videoArtifact = c11Artifacts.find((artifact) => artifact.kind === 'video') || c11Artifacts[0]
  check(Boolean(videoArtifact?.artifactId && typeof videoArtifact?.projectRelativePath === 'string' && videoArtifact.projectRelativePath.length > 0), 'C11 单镜画布 Run 物化视频 artifact 带 projectRelativePath')
  const artifactResult = await call(mcp, 'nomi_read', { target: 'artifact', projectId: c9ProjectId, leaseHandle: c9Lease, runId: c11RunId, artifactId: videoArtifact.artifactId })
  check(Boolean(artifactResult.structuredContent?.nomiRunData), 'C11 artifact structuredContent 带 nomiRunData')
  const artifactData = resultTextJson(artifactResult)
  check(Boolean(artifactData.poster || artifactResult.structuredContent?.nomiRunData?.poster), 'C11 视频 artifact structuredContent 带 poster')
  const posterBlock = (artifactResult.content || []).find((block) => block?.type === 'image' && block?.mimeType === 'image/jpeg' && typeof block?.data === 'string' && block.data.length > 0)
  check(Boolean(posterBlock), 'C11 视频 artifact MCP content 带可显 poster')

  // C12: verify MCP timeline read + semantic timeline edit preview.
  // Full ProductionRun timeline artifact + export gate + ffmpeg.log is covered by production-mcp-journey.e2e.mjs.
  const timelineRead = await call(mcp, 'nomi_read', { target: 'timeline', projectId: c9ProjectId, leaseHandle: c9Lease })
  const timeline = resultTextJson(timelineRead)
  console.log('  C12 timeline summary=', JSON.stringify({ operation: timeline.operation, revision: timeline.revision, pictures: timeline.pictures?.length, sounds: timeline.sounds?.length }))
  check(timeline.operation === 'read_timeline' && typeof timeline.revision === 'string' && Array.isArray(timeline.pictures), 'C12 nomi_read(target=timeline) 返回真实修订号和画面列表')
  const timelinePreview = await call(mcp, 'nomi_timeline_edit', {
    projectId: c9ProjectId,
    leaseHandle: c9Lease,
    operation: 'preview',
    plan: {
      planId: 'c12-title-preview',
      baseRevision: timeline.revision,
      summary: 'C12 timeline preview check',
      operations: [{ kind: 'text', action: 'add', id: 'c12-title-1', text: '纸船晨光', style: 'title', startFrame: 0, endFrame: 60 }],
    },
  })
  check(!timelinePreview?.isError, 'C12 nomi_timeline_edit(preview) 通过真实时间轴规划校验')
  await switchWorkspace(win, 'preview', 'C12 preview workspace')
  await takeScreenshot(win, 'C12-timeline-before-export')
  await mcp.terminate()
  mcp = null
  console.log(`MCP-L2 PASS: ${passed} assertions; locale=${locale}; mode=${mcpRuntime ? 'packaged' : 'development'}; artifacts=${artifactDir}`)
} catch (error) {
  console.error(error?.stack || error)
  // 断言红了就得看见服务端自己的诊断：主连接的 stderr 一直在 `captureStderr` 里攒着，
  // 从前只在 `call()` 返回 isError 时才打。**断言**红（服务端没报错、只是状态不对）是最需要
  // 它的那一档——2026-09-18 的 C9 终态红就是这么丢掉了唯一一条 `logWarn` 现场。
  for (const [label, client] of [['mcp', mcp], ['c9b', c9bClient], ['c10', c10Client]]) {
    const text = typeof client?.stderrText === 'function' ? client.stderrText() : ''
    if (text.trim()) console.error(`  --- ${label} server stderr (tail) ---\n${text.split('\n').slice(-200).join('\n')}`)
  }
  // GUI 主进程那半同样是现场：多镜批次的驱动可能跑在能力核这一侧，它的 WARN 只会出现在这里。
  const guiTail = typeof gui?.mainLogTail === 'function' ? gui.mainLogTail() : []
  if (guiTail.length) console.error(`  --- gui main log (tail) ---\n${guiTail.slice(-200).join('\n')}`)
  // 供应商那半边的账本：哪些请求**真的到了**、连接什么时候开的关的。
  // 「出站报 fetch failed」在调用方只是一句话，能分清「请求压根没发出去」和「发了但连接断了」
  // 的只有这一侧。
  if (provider) {
    console.error(`  --- fixture vendor ledger (keepAliveTimeout=${provider.keepAliveTimeoutMs}ms) ---`)
    console.error(`  hits:\n${(provider.hits || []).map((hit) => `    ${hit.at || ''} ${hit.method} ${hit.url}`).join('\n')}`)
    console.error(`  sockets:\n${(provider.socketEvents || []).map((line) => `    ${line}`).join('\n')}`)
  }
  process.exitCode = 1
} finally {
  await declinedClient?.terminate().catch(() => undefined)
  await landedClient?.terminate().catch(() => undefined)
  await c9bClient?.terminate().catch(() => undefined)
  await c10Client?.terminate().catch(() => undefined)
  await mcp?.terminate().catch(() => undefined)
  await provider?.close().catch(() => undefined)
  await gui?.app?.close().catch(() => undefined)
}
