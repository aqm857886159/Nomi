import fs from 'node:fs'
import path from 'node:path'
import { expect, screenshotSettled } from './_assert.mjs'
import { openCanvas, readProject } from './agent-runtime-walk-support.mjs'
import { collapseAgentPanel, newProjectEntry, openRailDrawer, canvasSetZoomPercent } from './_shell.mjs'
import { spawnMcpStdioClient, parseToolResult } from './_mcpJourney.mjs'
import { quietElectronSpawn, repoRoot } from './_launchApp.mjs'
import { ENV_KEY_VAR } from './_paidEnvKey.mjs'
import { findNodeHitPoint } from './_canvasHit.mjs'
import { stationTimeout } from './_station-budget.mjs'

/** An isolated MCP transport calls the exact production declaration handler, without an LLM. */
export async function relayModelClient({ settingsDir, userDataDir, tempRoot, env = {} }) {
  const capabilityDir = path.join(tempRoot, 'capability')
  fs.mkdirSync(capabilityDir, { recursive: true })
  const childEnv = { ...env, [ENV_KEY_VAR]: '', NOMI_TEST_NETWORK_GUARD: '1' }
  const quiet = quietElectronSpawn(['-r', path.join(repoRoot, 'scripts/walkthrough-network-guard.cjs'), repoRoot, '--disable-gpu'], { env: childEnv })
  const client = spawnMcpStdioClient({ settingsDir, userDataDir, projectsDir: path.join(tempRoot, 'projects'), capabilityDir,
    captureStderr: true,
    runtime: { command: quiet.command, args: quiet.args, cwd: repoRoot, env: quiet.options.env },
    env: childEnv,
  })
  await client.initialize(stationTimeout())
  return {
    async call(name, args) {
      const result = parseToolResult(await client.callTool(name, args))
      const value = result.json ?? result.outcome
      if (result.isError || value?.ok === false) throw new Error(JSON.stringify(value || { text: result.text }))
      return value
    },
    close: () => client.terminate(),
  }
}

export async function captureRelayScreen(win, directory, tag) {
  fs.mkdirSync(directory, { recursive: true })
  await screenshotSettled(win, { path: path.join(directory, `${tag}.png`) })
  const text = await win.locator('body').innerText()
  fs.writeFileSync(path.join(directory, `${tag}.txt`), text)
  return text
}

// The older runtime helper waits for a Chinese-only document label. Keep this journey bilingual.
export async function createRelayProject(walk, win) {
  await newProjectEntry(win).click()
  await expect(win.locator('[aria-label="创作文档编辑区"] .tiptap[contenteditable="true"], [aria-label="Creation document editor"] .tiptap[contenteditable="true"]')).toBeVisible()
  const projectId = await win.evaluate(() => new URL(location.href).searchParams.get('projectId') ?? new URLSearchParams(location.hash.split('?')[1] ?? '').get('projectId'))
  expect(projectId).toMatch(/^project-/)
  const project = (await win.evaluate(() => window.nomiDesktop.projects.listAsync())).find((item) => item.id === projectId)
  expect(project?.rootPath).toBeTruthy()
  expect(path.relative(walk.report.tempRoot, project.rootPath).startsWith('..')).toBe(false)
  Object.assign(walk.report, { projectId, projectRoot: project.rootPath })
  return { projectId, projectRoot: project.rootPath, name: project.name }
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Scope selection to the open combobox; closed dropdowns retain hidden option labels.
 * The menu shows the row's display name: a declared relay row shows its id, a built-in row shows its label
 * (gpt-image-2.6-flare → 「GPT Image 2.6 Flare」), so an option matches either exactly.
 */
export function relayModelOption(win, modelKey, label, extraNames = []) {
  const names = [...new Set([modelKey, label, ...extraNames].filter(Boolean))].map(escapeRegExp)
  return win.locator('[data-nomi-select-dropdown]:visible').getByRole('option').filter({ has: win.getByText(new RegExp(`^(?:${names.join('|')})$`)) })
}

/**
 * Shared free/paid segment: select the declared model, prepare one video (or image, `kind: 'image'`), stop before generate.
 * `beforeModelPick({ nodeId, node, projectId, projectRoot })` runs after the composer is open and before the model menu:
 * the menu lists models by the node's current mode (no reference = text mode), so a model without a text mode only
 * shows up after a creator has put a reference in.
 */
export async function prepareRelayVideo({ win, newProject, model, capture, kind = 'video', beforeModelPick, extraOptionNames = [] }) {
  const { projectId, projectRoot } = await newProject()
  await openCanvas(win)
  await collapseAgentPanel(win)
  const before = new Set(((await readProject(win, projectId)).payload.generationCanvas.nodes ?? []).map((n) => n.id))
  await win.getByRole('button', { name: kind === 'image' ? /添加图片节点|Add image node/i : /添加视频节点|Add video node/i }).first().click()
  const fresh = async () => (await readProject(win, projectId)).payload.generationCanvas.nodes.find((n) => !before.has(n.id) && n.kind === kind)
  await expect.poll(async () => Boolean(await fresh()), { timeout: stationTimeout() }).toBe(true)
  const id = (await fresh()).id
  const node = win.locator(`[data-node-id="${id}"]`)
  // A reload drops the selection and fit-view overshoots: use the zoom UI and a real pointer target.
  // At 100% an input-driven mode's composer and option list leave the viewport, so stay at 60%.
  const exposeComposer = async () => {
    await canvasSetZoomPercent(win, 60, 'Keep the node, its composer and the model options visible')
    const hit = await findNodeHitPoint(win, { nodeSelector: `.react-flow__node[data-id="${id}"]` })
    expect(hit, 'The node has a real pointer target').toBeTruthy()
    await win.mouse.click(hit.x, hit.y)
  }
  await exposeComposer()
  const prompt = 'A blue glass marble rolls across a white table in morning light'
  const writePrompt = () => node.locator('[contenteditable="true"]').last().fill(prompt)
  if (beforeModelPick) {
    // 先写字再放图：放进来的图在字里也有一枚头像，后面再整段重写会连头像带参考一起删掉。
    await writePrompt()
    await beforeModelPick({ nodeId: id, node, projectId, projectRoot })
  }
  const projection = await win.evaluate(async (want) => {
    const rows = await window.nomiDesktop.modelCatalog.listModels({})
    const row = rows.find((r) => r.vendorKey === want.vendorKey && r.modelKey === want.modelKey)
    return row ? { label: row.labelZh, kind: row.kind, enabled: row.enabled, published: row.published, publishedModes: row.publishedModes, availability: row.availability } : null
  }, model)
  console.log('[relay] catalog projection', JSON.stringify(projection))
  console.log('[relay] picker evidence', JSON.stringify({ node: await fresh(), videoRows: await win.evaluate(async (rowKind) => (await window.nomiDesktop.modelCatalog.listModels({ kind: rowKind, enabled: true })).filter((row) => row.availability?.usable).map(({ vendorKey, modelKey, publishedModes, availability }) => ({ vendorKey, modelKey, publishedModes, availability })), kind) }))
  await node.locator('[data-bar-segment="model-params"] button').first().click()
  await capture('model-menu')
  let neededReload = false
  const option = () => relayModelOption(win, model.modelKey, projection?.label, extraOptionNames)
  if (!(await option().count())) {
    await capture('model-missing-before-reload')
    await win.keyboard.press('Escape')
    await win.reload()
    await node.waitFor({ state: 'visible', timeout: stationTimeout() })
    await exposeComposer()
    await node.locator('[data-bar-segment="model-params"] button').first().click()
    await capture('model-menu-after-reload')
    neededReload = true
  }
  // This is the visible model menu, never a catalog/meta write that skips model selection.
  await option().click()
  if (!beforeModelPick) await writePrompt()
  await expect.poll(async () => {
    const n = await fresh()
    return { vendorKey: n?.meta?.modelVendor, modelKey: n?.meta?.modelKey, prompt: n?.prompt }
  }, { timeout: stationTimeout() }).toEqual({ ...model, prompt: beforeModelPick ? expect.stringContaining(prompt) : prompt })
  await capture('before-generate')
  const generated = (await fresh()).runs ?? []
  expect(generated.length, 'free segment ends before a generated run exists').toBe(0)
  return { projectId, projectRoot, nodeId: id, node, projection, neededReload }
}

/** Shared paid/rehearsal segment: exactly one click, local asset, decoder and browser playback. */
export async function generateRelayVideo({ win, prepared, capture, kind = 'video' }) {
  const { node, projectId, nodeId } = prepared
  const readNode = async () => (await readProject(win, projectId)).payload.generationCanvas.nodes.find((n) => n.id === nodeId)
  const previousRunIds = new Set(((await readNode()).runs || []).map((run) => run.id))
  await node.locator('[data-bar-segment="generate"]').click()
  let phase
  await expect.poll(async () => {
    if (((await readNode()).runs || []).some((run) => !previousRunIds.has(run.id))) phase = 'submitted'
    else if (await win.locator('[data-spend-confirm-dialog]').isVisible()) phase = 'confirmation'
    else phase = 'waiting'
    return phase
  }, { timeout: stationTimeout() }).not.toBe('waiting')
  if (phase === 'confirmation') {
    await capture('confirmation')
    await win.locator('[data-spend-confirm-dialog] [data-spend-confirm-action="confirm"]').click()
  }
  let landed, freshRuns
  await expect.poll(async () => {
    landed = await readNode()
    freshRuns = (landed.runs || []).filter((run) => !previousRunIds.has(run.id))
    return freshRuns[0]?.status || 'unsubmitted'
  }, { timeout: stationTimeout({ turns: 2 }) }).toMatch(/^(success|error|failed|recoverable|cancelled)$/)
  expect(freshRuns, 'one generation intent creates exactly one new run').toHaveLength(1)
  expect(freshRuns[0].status, 'the new run succeeds; an old success cannot satisfy this check').toBe('success')
  await expect(node).toHaveAttribute('data-status', 'success')
  expect(landed.result?.url).toMatch(/^nomi-local:\/\/asset\//)
  const { probeLandedMedia } = await import('./_agentVideoPaid.mjs')
  const media = await probeLandedMedia(prepared.projectRoot, projectId, landed.result.url)
  expect(media.probe.kind).toBe(kind)
  const playable = kind === 'image'
    ? await node.locator('img').first().evaluate(async (image) => {
      await image.decode()
      return { readyState: 4, width: image.naturalWidth, duration: 0 }
    })
    : await node.locator('video').first().evaluate(async (video) => {
      await video.play()
      return { readyState: video.readyState, width: video.videoWidth, duration: video.duration }
    })
  expect(playable.width).toBeGreaterThan(0)
  await capture('landed')
  let stored
  await expect.poll(async () => {
    stored = (await win.evaluate((id) => window.nomiDesktop.assets.list({ projectId: id }), projectId)).items.find((asset) => asset.data?.url === landed.result.url)
    return Boolean(stored && stored.data.mediaType === kind)
  }, { timeout: stationTimeout() }).toBe(true)
  const library = await openRailDrawer(win, 'assets', 'Open the project asset library')
  // 全部素材保留原文件名供检索，界面显示所属镜头。不能拿第一张同名卡顶替本次落盘。
  expect(stored.projectId).toBe(projectId)
  expect(stored.name).toBeTruthy()
  await library.getByRole('searchbox').fill(stored.name)
  const card = library.locator('[role="button"][draggable="true"]')
  await expect(card).toHaveCount(1)
  await expect(card).toBeVisible()
  await expect(card).toHaveAttribute('aria-label', /\S/)
  const caption = await card.getAttribute('aria-label')
  // 一张素材卡的镜名和版本分开显示，整行与内层都可能有同一 title。
  const line = card.locator('[data-media-caption="true"]')
  await expect(line).toHaveAttribute('title', caption)
  await expect(line.locator('bdi')).toBeVisible()
  const parts = line.locator('bdi, bdi + span').filter({ visible: true })
  await expect.poll(async () => (await parts.allInnerTexts()).join(' · ')).toBe(caption)
  if (kind === 'video') await expect(card.locator('[data-asset-play]')).toBeVisible()
  if (stored.data.thumbnailUrl) await expect(card.locator('img')).toHaveAttribute('src', stored.data.thumbnailUrl)
  await capture('asset-library')
  return { nodeId, runId: freshRuns[0].id, taskId: freshRuns[0].taskId, url: landed.result.url, media, playable, library: { id: stored.id, name: stored.name, mediaType: stored.data.mediaType } }
}
