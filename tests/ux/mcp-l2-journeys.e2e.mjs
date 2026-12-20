import { require as tsxRequire } from 'tsx/cjs/api'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import { launchNomiApp } from './_launchApp.mjs'
import { makeIsolatedDirs, packagedMcpRuntime, parseToolResult, spawnMcpStdioClient } from './_mcpJourney.mjs'
import { startFakeApimartServer, writeFakeApimartCatalog } from './_mcpL2Fixture.mjs'
import { expectAbsent, expectHidden, expectVisible, proveProbe } from './_assert.mjs'
import { newProjectEntry, switchWorkspace } from './_shell.mjs'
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
      NOMI_E2E_PRODUCTION_FIXTURE: '1',
      // In packaged mode app.isPackaged===true guards the fixture; opt back in
      // with the three-flag escape hatch (NOMI_E2E + NOMI_E2E_PRODUCTION_FIXTURE
      // + NOMI_E2E_PACKAGED_FIXTURE) so the export driver uses the fixture path
      // instead of assertDraftFilmReady against the renderer timeline state.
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
  const importedReference = await call(mcp, 'nomi_asset_import', { projectId: c9ProjectId, path: provider.referencePath, title: 'C9 reference' })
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
  // C9 两条腿，钉住付费卡① 第 14 条在外部 MCP 这条路上也成立：付费门的收据批的是信封里冻住的那几镜，
  // 不是「项目此刻的版本」。
  //   · 停掉的那一份（fail-closed）：卡开着时这次操作被取消，那道门不再等批准——点了确认也绝不开跑、不碰供应商。
  //   · 正常那一份（确定性注入）：卡开着时项目真实保存一次（revision +1），点确认照样开跑。
  // 第二条就是 CI 时红时绿的那一下（#1042 合并提交、#1002 首跑：「receipt projectRevision does not
  // match the current scope」）——以前靠运气躲开 GUI 自己的保存，现在每次都主动保存一次。
  const generationCard = win.getByRole('dialog', { name: text('runtime.capability.generationGateBatchTitle'), exact: true })
  // 卡没浮出来时，gate 往往已经带着原因回来了：等卡的同时盯住它，红的时候报它的原话，而不是一句 waitFor 超时。
  const waitForGenerationCard = async (gatePromise, label) => {
    const gateFirst = gatePromise.then((result) => ({ result }))
    const winner = await Promise.race([generationCard.waitFor({ timeout: 20_000 }).then(() => null), gateFirst])
    if (winner) throw new Error(`${label}: gate answered before any confirmation card appeared: ${JSON.stringify(winner.result)}`)
  }
  const stoppedOperationId = operationId
  const stoppedGatePromise = mcp.callTool('nomi_operation_gate', { projectId: c9ProjectId, leaseHandle: c9Lease, operationId: stoppedOperationId, phase: 'request' }, { timeoutMs: 120_000 })
  await waitForGenerationCard(stoppedGatePromise, 'C9 stopped leg')
  await takeScreenshot(win, 'C9-generation-gate-stale')
  const cancelledWhileOpen = await call(mcp, 'nomi_operation_control', { projectId: c9ProjectId, leaseHandle: c9Lease, operationId: stoppedOperationId, action: 'cancel' })
  const cancelledWhileOpenData = resultTextJson(cancelledWhileOpen)
  check((cancelledWhileOpenData.operation || resultData(cancelledWhileOpen).operation)?.state === 'cancelled', 'C9 卡开着时取消这次操作，计划不再可提交')
  await generationCard.locator('[data-production-action="confirm"]').click()
  const stoppedGate = await stoppedGatePromise
  check(stoppedGate?.isError === true, 'C9 已取消的那道门：点了确认也被结构化拒绝（不吞错）')
  check(provider.hits.filter((hit) => /^\/v1\/(images|videos)\/generations$/.test(hit.url || '')).length === 0, 'C9 已取消的那道门：一步都不碰供应商')

  const retryPlanned = await call(mcp, 'nomi_operation_plan', { projectId: c9ProjectId, leaseHandle: c9Lease, shots: c9Shots })
  const retryPlannedData = resultTextJson(retryPlanned)
  operationId = retryPlannedData.operation?.operationId || resultData(retryPlanned).operation?.operationId
  check(typeof operationId === 'string' && operationId.length > 0 && operationId !== stoppedOperationId, 'C9 取消后重新创建四镜 operation')
  const retryPreview = await call(mcp, 'nomi_operation_preview', { projectId: c9ProjectId, leaseHandle: c9Lease, operationId })
  const retryPreviewData = resultTextJson(retryPreview)
  check(retryPreviewData.pricing?.shots?.length === 4 || retryPreviewData.pricing?.total?.unknownShotCount !== undefined, 'C9 确认前重新生成四镜定价投影')
  const retryGatePromise = mcp.callTool('nomi_operation_gate', { projectId: c9ProjectId, leaseHandle: c9Lease, operationId, phase: 'request' }, { timeoutMs: 120_000 })
  await waitForGenerationCard(retryGatePromise, 'C9 confirm leg')
  await takeScreenshot(win, 'C9-generation-gate-reconfirm')
  // projects.save 是 App 自己的异步保存锁路径（manifest 锁收据落地才 resolve），和渲染层自动保存是同一扇门。
  const savedWhileOpen = await win.evaluate(async (id) => {
    const projects = window.nomiDesktop?.projects
    const current = projects?.read?.(id)
    if (!projects?.save || !current) throw new Error('C9 save-while-open probe could not read the isolated project')
    const before = Number(current.revision)
    const saved = await projects.save(id, { ...current, name: `${String(current.name || 'C9 project')} saved while confirming` })
    return { before, receipt: saved }
  }, c9ProjectId)
  const savedReceipt = unwrapIpcResult(savedWhileOpen.receipt, 'nomi:projects:save-async')
  check(Number.isInteger(savedWhileOpen.before) && Number(savedReceipt?.revision) === savedWhileOpen.before + 1, 'C9 卡开着时项目真实保存一次，revision +1')
  await generationCard.locator('[data-production-action="confirm"]').click()
  const gated = await retryGatePromise
  if (gated?.isError) {
    console.log('  nomi_operation_gate retry error=', JSON.stringify(gated))
    throw new Error(`nomi_operation_gate retry: ${parseToolResult(gated).text}`)
  }
  const gatedData = resultTextJson(gated)
  const challenge = gatedData.challenge || resultData(gated).challenge
  const gateShots = challenge?.shots?.shots || []
  check(gateShots.length === 4 && gateShots.every((shot) => Array.isArray(shot.referenceMedia) && shot.referenceMedia.some((item) => item.assetId === referenceAssetId)), 'C9 gate challenge 含四镜参考媒体投影')
  // J06 — gate challenge 不再硬编 ETA，应给 coldstart 区间（waitSecondsHigh > waitSeconds, etaBasis='coldstart'）
  const gateEtaBasis = challenge?.shots?.etaBasis
  const gateWaitLow = challenge?.shots?.waitSeconds
  const gateWaitHigh = challenge?.shots?.waitSecondsHigh
  check(gateEtaBasis === 'coldstart' && typeof gateWaitLow === 'number' && typeof gateWaitHigh === 'number' && gateWaitHigh > gateWaitLow, 'C9 gate challenge ETA 为 coldstart 区间而非固定点值')
  check(Boolean(gatedData.started || resultData(gated).started), 'C9 gate request 完成确认并进入 execute')

  // C9b: 「在调用方点同意」端到端旅程
  // 验证：客户端声明 elicitation 时，确认弹在调用方（surface: 'client'），Nomi 应用内生成确认卡不出现。
  // 两段式（expectAbsent 需阳性基线，_assert.mjs 签名强制）：
  //   Phase A 基线：无 elicitation 的 mcp 客户端触发 gate → GUI 确认卡真的会浮（proveProbe 证探针活）。
  //   Phase B 不变量：有 elicitation 的 c9bClient 触发 gate → 客户端自动 accept → 0 张 GUI 卡。
  // 注：elicitation 路径确认后由主进程验收 client confirmation receipt，直接进入 execute；
  // 因而这条 E2E 同时覆盖「弹在调用方且 Nomi 卡不出现」与「确认后真实启动」两个不变量。
  // Phase A 必须落在 GUI 当前 C9 项目，才能证明 Nomi 兜底卡确实会浮出。
  // Phase B 改用 c9bClient 自己创建的项目；project selection handle 是
  // connection-bound，不能把主 mcp 的句柄跨连接交给 c9bClient。
  const c9bProjectId = c9ProjectId
  const c9bLease = c9Lease
  const c9bReference = reference
  check(Boolean(c9bProjectId && c9bLease), 'C9b 复用当前已打开项目与主连接 lease')
  // 两镜计划（比 C9 少，仅用来激活 gate 门，不需要四镜）
  const c9bShots = [0, 1].map((index) => ({
    shotId: `c9b-shot-${index + 1}`, role: 'shot', included: true,
    candidate: {
      candidateId: `c9b-candidate-${index + 1}`, revision: 1, moduleId: 'generation.single-shot',
      providerId: videoModel.providerId, modelId: videoModel.modelId,
      ...(videoModel.variants?.[0]?.id ? { variantId: videoModel.variants[0].id } : {}),
      mode: 'image_to_video', ...(mode?.id ? { modeId: mode.id } : {}),
      prompt: `C9b 客户端确认旅程 ${index + 1}`, parameters: {}, references: [c9bReference],
    },
  }))
  // Phase A 基线：用无 elicitation 的 mcp 客户端触发 gate，证 GUI 卡真的会出现（探针活）
  const c9bBaselinePlanned = await call(mcp, 'nomi_operation_plan', { projectId: c9bProjectId, leaseHandle: c9bLease, shots: c9bShots })
  const c9bBaselinePlannedData = resultTextJson(c9bBaselinePlanned)
  const c9bBaselineOperationId = c9bBaselinePlannedData.operation?.operationId || resultData(c9bBaselinePlanned).operation?.operationId
  check(typeof c9bBaselineOperationId === 'string' && c9bBaselineOperationId.length > 0, 'C9b Phase A 基线计划已创建')
  await call(mcp, 'nomi_operation_preview', { projectId: c9bProjectId, leaseHandle: c9bLease, operationId: c9bBaselineOperationId })
  const c9bGenerationCard = generationCard
  const c9bBaselineGatePromise = mcp.callTool('nomi_operation_gate', { projectId: c9bProjectId, leaseHandle: c9bLease, operationId: c9bBaselineOperationId, phase: 'request' }, { timeoutMs: 30_000 })
  // proveProbe 阻塞至卡出现：若等不到，说明 Phase A 基线失效，后续 expectAbsent 是空话——在这里报红
  const c9bBaselineProof = await proveProbe(c9bGenerationCard, 'Phase A 基线：无 elicitation 客户端触发 gate 时 Nomi 会弹出 GUI 确认卡', 20_000)
  check(true, 'C9b Phase A 基线成立：非 elicitation 客户端 → GUI 生成确认卡浮出（探针活，expectAbsent 有意义）')
  await takeScreenshot(win, 'C9b-phase-a-baseline-gui-card')
  // 关闭基线卡（不确认，避免实际启动生成），并取消这条仅作探针的 Phase A 计划，避免留在 awaiting_contract 抢走 C12 任务中心当前卡
  await c9bGenerationCard.locator('[data-production-action="ignore"]').click()
  await expectAbsent(c9bGenerationCard, { provenBy: c9bBaselineProof, message: 'C9b baseline confirmation was ignored without generation' })
  await c9bBaselineGatePromise.catch(() => {})
  await call(mcp, 'nomi_operation_control', { projectId: c9bProjectId, leaseHandle: c9bLease, operationId: c9bBaselineOperationId, action: 'cancel' })
  // Phase B：c9bClient（声明 elicitation）在自己的项目上创建计划。
  // projectSelectionHandle 是 connection-bound（含 sessionId/connectionNonce），
  // 不能把 Phase A 的 mcp 句柄跨连接交给 c9bClient；这样测到的只会是
  // lease_invalid，而不是调用方 elicitation 的真实语义。独立项目还避免
  // 第二个 active Run 抢走 Nomi 任务中心的当前卡，保证 C12 后续 UI 走查
  // 仍然指向四镜 C9 Run。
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
  check(Boolean(c9bElicitProjectId && c9bElicitSelectionHandle), 'C9b Phase B elicitation 项目选择句柄来自同一连接 project_create')
  const c9bElicitSession = await call(c9bClient, 'nomi_session_open', { projectSelectionHandle: c9bElicitSelectionHandle })
  const c9bElicitSessionData = resultTextJson(c9bElicitSession)
  const c9bElicitLease = c9bElicitSessionData.leaseHandle || resultData(c9bElicitSession).leaseHandle
  check(typeof c9bElicitLease === 'string' && c9bElicitLease.length > 20, 'C9b Phase B elicitation 客户端 session/open 成功')
  const c9bElicitImportedReference = await call(c9bClient, 'nomi_asset_import', { projectId: c9bElicitProjectId, path: provider.referencePath, title: 'C9b reference' })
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
  check(typeof c9bElicitOperationId === 'string' && c9bElicitOperationId.length > 0, 'C9b Phase B elicitation 客户端 operation_plan 成功')
  await call(c9bClient, 'nomi_operation_preview', { projectId: c9bElicitProjectId, leaseHandle: c9bElicitLease, operationId: c9bElicitOperationId })
  // 触发 gate——elicitation 客户端自动 accept，确认在调用方侧发生
  // callTool 不抛 isError 错误（只抛协议级错误），结果保留以供断言
  const c9bGateResult = await c9bClient.callTool('nomi_operation_gate', { projectId: c9bElicitProjectId, leaseHandle: c9bElicitLease, operationId: c9bElicitOperationId, phase: 'request' }, { timeoutMs: 30_000 })
  console.log('  C9b gate result=', JSON.stringify({
    isError: c9bGateResult?.isError,
    elicitationCount: c9bClient.elicitationCount(),
    started: Boolean(resultTextJson(c9bGateResult)?.started),
  }))
  // 断言 1：客户端真的被问了（surface: 'client' 的直接证据）
  check(c9bClient.elicitationCount() >= 1, 'C9b ① elicitationCount ≥ 1：客户端被问了，确认在调用方侧发生（surface: client）')
  // 断言 2：主进程能验收客户端确认收据并继续 execute。该路径曾因
  // verifyClientGenerationConfirmation 未接入而退回 human_approval_required。
  const c9bOutcome = resultTextJson(c9bGateResult)
  check(c9bGateResult?.isError !== true && Boolean(c9bOutcome?.started),
    'C9b ② 客户端确认收据被主进程验收，gate 返回 started=true')
  // 断言 3：Nomi 应用内生成确认卡全程未出现（两段式，阳性基线由 Phase A proveProbe 证明）
  await expectAbsent(c9bGenerationCard, { provenBy: c9bBaselineProof, message: 'C9b ③ elicitation 客户端确认时 Nomi 应用内生成确认卡不应出现' })
  check(true, 'C9b ③ Nomi 应用内生成确认卡持续缺席（expectAbsent 通过：不存在且保持窗口内未冒出）')
  await takeScreenshot(win, 'C9b-phase-b-no-gui-card')
  await c9bClient.terminate()
  c9bClient = null
  const providerSubmissionsBeforeC10 = provider.hits.filter((hit) => /^\/v1\/(images|videos)\/generations$/.test(hit.url || '')).length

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
    target: 'run_events', projectId: c10ProjectId, runId: c10RunId, afterCursor: 999_999, waitMs: 25_000,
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

  let cursor = 0
  let finalEvents = null
  let terminalRunStatus = ''
  const terminalStatuses = new Set(['completed', 'succeeded', 'failed', 'cancelled', 'attention'])
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const events = await call(mcp, 'nomi_read', { target: 'run_events', projectId: c9ProjectId, runId: operationId, afterCursor: cursor, waitMs: 1_000 })
    const eventsData = resultTextJson(events)
    finalEvents = eventsData
    cursor = Number.isInteger(eventsData.nextCursor) ? eventsData.nextCursor : cursor
    const observedRun = await call(mcp, 'nomi_read', { target: 'run', projectId: c9ProjectId, runId: operationId })
    terminalRunStatus = String(resultTextJson(observedRun).status || resultData(observedRun).status || '')
    if (terminalStatuses.has(terminalRunStatus) || terminalRunStatus === 'awaiting_rough_cut_review') break
  }
  check(Boolean(finalEvents) && Number.isInteger(finalEvents.nextCursor), 'C9 nomi_read(run_events) 轮询返回真实事件账本')
  const c9Run = await call(mcp, 'nomi_read', { target: 'run', projectId: c9ProjectId, runId: operationId })
  const c9RunData = resultTextJson(c9Run)
  console.log('  C9 terminal events=', JSON.stringify(finalEvents))
  console.log('  C9 run payload=', JSON.stringify({ text: parseToolResult(c9Run).text, structured: c9Run.structuredContent }))
  check(terminalRunStatus === 'awaiting_rough_cut_review', 'C9 run_events 轮询观察到粗剪审核终态')
  const c9Artifacts = c9RunData.artifacts || resultData(c9Run).artifacts || []
  check(c9Artifacts.length >= 4 && c9Artifacts.every((artifact) => typeof artifact.projectRelativePath === 'string' && artifact.projectRelativePath.length > 0), 'C9 四镜物化且每个 artifact 带 projectRelativePath')
  check(provider.hits.filter((hit) => /^\/v1\/(images|videos)\/generations$/.test(hit.url || '')).length === providerSubmissionsBeforeC10, 'C10 对账后没有新增供应商提交或孤儿付费提交')
  const videoArtifact = c9Artifacts.find((artifact) => artifact.kind === 'video') || c9Artifacts[0]
  const artifactResult = await call(mcp, 'nomi_read', { target: 'artifact', projectId: c9ProjectId, runId: operationId, artifactId: videoArtifact.artifactId })
  check(Boolean(artifactResult.structuredContent?.nomiRunData), 'C11 artifact structuredContent 带 nomiRunData')
  const artifactData = resultTextJson(artifactResult)
  check(Boolean(artifactData.poster || artifactResult.structuredContent?.nomiRunData?.poster), 'C11 视频 artifact structuredContent 带 poster')
  const posterBlock = (artifactResult.content || []).find((block) => block?.type === 'image' && block?.mimeType === 'image/jpeg' && typeof block?.data === 'string' && block.data.length > 0)
  check(Boolean(posterBlock), 'C11 视频 artifact MCP content 带可显 poster')

  // C12: the production driver has already arranged the real generated nodes;
  // read and validate that timeline through the MCP editing surface before
  // approving the export gate.
  const timelineRead = await call(mcp, 'nomi_timeline_read', { projectId: c9ProjectId, leaseHandle: c9Lease })
  const timeline = resultTextJson(timelineRead)
  const timelineTracks = Array.isArray(timeline.tracks) ? timeline.tracks : []
  console.log('  C12 timeline summary=', JSON.stringify({ operation: timeline.operation, revision: timeline.revision, tracks: timelineTracks.map((track) => ({ type: track.type, clips: track.clips?.length, clipTypes: (track.clips || []).map((clip) => clip.type) })) }))
  check(timeline.operation === 'read_timeline' && typeof timeline.revision === 'string', 'C12 nomi_timeline_read 返回真实时间轴修订号')
  const timelineArtifact = c9Artifacts.find((artifact) => artifact.kind === 'timeline')
  check(Boolean(timelineArtifact?.artifactId), 'C12 Run 产物包含持久时间轴编排')
  const timelineContentResult = await call(mcp, 'nomi_read', { target: 'artifact_content', projectId: c9ProjectId, runId: operationId, artifactId: timelineArtifact.artifactId })
  const timelineContent = timelineContentResult.structuredContent?.nomiOutcome || resultTextJson(timelineContentResult)
  check(timelineContent.artifactId === timelineArtifact.artifactId, 'C12 artifact_content 读回时间轴 artifact')
  const c9ProjectRoot = fs.readdirSync(dirs.projectsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(dirs.projectsDir, entry.name))
    .find((root) => {
      try { return JSON.parse(fs.readFileSync(path.join(root, '.nomi', 'project.json'), 'utf8')).id === c9ProjectId } catch { return false }
    })
  assert.ok(c9ProjectRoot, 'C12 project root exists before timeline read')
  const timelineFile = JSON.parse(fs.readFileSync(path.join(c9ProjectRoot, timelineArtifact.projectRelativePath), 'utf8'))
  const arrangedClips = timelineFile.timelineContract?.clips || timelineFile.arrangement?.timelineContract?.clips || []
  console.log('  C12 persisted timeline=', JSON.stringify({ kind: timelineFile.kind, clips: arrangedClips.length, durationFrames: timelineFile.timelineContract?.durationFrames || timelineFile.arrangement?.timelineContract?.durationFrames }))
  check(Array.isArray(arrangedClips) && arrangedClips.length >= 4, 'C12 持久时间轴编排包含四个生成镜头')
  await switchWorkspace(win, 'preview', 'C12 preview before export')
  await takeScreenshot(win, 'C12-timeline-before-export')

  const c9ReadyForExport = await call(mcp, 'nomi_read', { target: 'run', projectId: c9ProjectId, runId: operationId })
  const c9ReadyData = resultTextJson(c9ReadyForExport)
  const exportGate = (c9ReadyData.gates || resultData(c9ReadyForExport).gates || []).find((gate) => gate.scope === 'export' && gate.status === 'waiting')
  check(Boolean(exportGate?.gateId), 'C12 读到等待中的 export gate')
  const taskCenter = win.locator('[data-task-center-trigger="true"]')
  await taskCenter.click()
  const taskPanel = win.locator('[data-nomi-right-panel="tasks"]')
  await expectVisible(taskPanel.locator('[data-production-task-card]').first(), 'C12 任务中心加载制作卡')
  const cardTexts = await taskPanel.locator('[data-production-task-card]').allTextContents()
  console.log('  C12 task cards=', JSON.stringify(cardTexts))
  // The task center keeps the last opened Run card mounted; select the semantic
  // Run row by its stable task id when another production Run (such as C9b's
  // ignored baseline gate) currently owns that card, then reopen the panel.
  let productionCard = taskPanel.locator('[data-production-task-card]').filter({ hasText: text('generationCommon.production.status.roughCutReady') }).first()
  await proveProbe(taskPanel, 'C12 任务中心已打开')
  if (!(await productionCard.isVisible())) {
    const semanticRunRow = taskPanel.locator(`[data-task-id="production-run:${operationId}"]`).first()
    await semanticRunRow.waitFor({ timeout: 20_000 })
    await semanticRunRow.click()
    if (!(await taskPanel.isVisible().catch(() => false))) await taskCenter.click()
    productionCard = taskPanel.locator('[data-production-task-card]').filter({ hasText: text('generationCommon.production.status.roughCutReady') }).first()
  }
  await productionCard.waitFor({ timeout: 20_000 })
  await productionCard.locator('[data-production-primary-action]').click()
  const roughCutConfirm = win.locator('[data-confirm-dialog-confirm="true"]:visible').first()
  await roughCutConfirm.waitFor({ timeout: 20_000 })
  await roughCutConfirm.click()
  let reviewedStatus = ''
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const reviewed = await call(mcp, 'nomi_read', { target: 'run', projectId: c9ProjectId, runId: operationId })
    const reviewedData = resultTextJson(reviewed)
    reviewedStatus = String(reviewedData.status || resultData(reviewed).status || '')
    if (reviewedStatus === 'awaiting_export') break
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  check(reviewedStatus === 'awaiting_export', 'C12 粗剪审看确认后进入 awaiting_export')
  if (await taskPanel.isVisible().catch(() => false)) await win.locator('[data-task-center-trigger="true"]').click()
  await win.locator('[data-task-center-trigger="true"]').click()
  const exportPrimary = taskPanel.locator('[data-production-task-card] [data-production-primary-action]').first()
  await exportPrimary.waitFor({ timeout: 20_000 })
  await exportPrimary.click()
  const exportDialog = win.getByRole('dialog', { name: text('generationCommon.production.gate.exportTitle'), exact: true })
  await exportDialog.waitFor({ timeout: 20_000 })
  await takeScreenshot(win, 'C12-export-gate')
  await exportDialog.locator('[data-spend-confirm-action="confirm"]').click()
  await win.waitForTimeout(500)
  check(true, 'C12 export gate 经 Nomi 任务中心确认卡批准')

  let completedRun = c9RunData
  let completedStatus = ''
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const observed = await call(mcp, 'nomi_read', { target: 'run', projectId: c9ProjectId, runId: operationId })
    completedRun = resultTextJson(observed)
    completedStatus = String(completedRun.status || resultData(observed).status || '')
    if (completedStatus === 'completed' || completedStatus === 'needs_attention') break
    await new Promise((resolve) => setTimeout(resolve, 1_000))
  }
  check(completedStatus === 'completed', 'C12 export driver 完成并回写 Run')
  const exportArtifact = (completedRun.artifacts || []).find((artifact) => artifact.kind === 'export')
  check(typeof exportArtifact?.projectRelativePath === 'string' && exportArtifact.projectRelativePath.startsWith('exports/'), 'C12 Run 产物带项目内 MP4 路径')
  const projectRoot = c9ProjectRoot
  const runDir = path.join(projectRoot, '.nomi', 'runs', operationId)
  const manifest = JSON.parse(fs.readFileSync(path.join(runDir, 'manifest.json'), 'utf8'))
  const executionPath = path.join(runDir, 'export-execution.json')
  const execution = JSON.parse(fs.readFileSync(executionPath, 'utf8'))
  check(manifest.execution?.backend === execution.backend && Array.isArray(manifest.timeline?.tracks) && Object.keys(manifest.assets || {}).length > 0, 'C12 run manifest 与 export execution 的 tracks/assets/backend 对账')
  const ffmpegLogPath = path.join(runDir, 'ffmpeg.log')
  check(fs.existsSync(ffmpegLogPath) && fs.statSync(ffmpegLogPath).size >= 0, 'C12 manifest 对应 ffmpeg.log 已落盘')
  check(typeof execution.buildSha === 'string' && execution.buildSha.length > 0, 'C12 export-execution.json 落盘 buildSha')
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
