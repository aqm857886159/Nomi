import { makeTempDir } from '../../scripts/_test-temp.mjs'
// 分镜表 v5 Phase C 走查（R13/R16）：只走真实 Electron/IPC/渲染/项目文件源，零生成额度。
// 覆盖 @ 入口与四类候选来源、绑定（插胶囊）/解绑（删胶囊）、文本顺序、骨架预设。
// 12-27（nomi-collab #461）：@ 选的三张图参考栏里都在、关掉重开还在、发给供应商的那一份里都有；
// 字里多一枚图（粘贴、撤销回来）参考栏跟着多一张；老项目打开不改一个字。供应商是本机回环夹具，看它收到了什么。
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchNomiApp } from './_launchApp.mjs'
import { buildWalkCatalog } from './_world.mjs'
import { clickOrFail, expect, expectAbsent, expectCount, expectText, expectVisible, proveProbe, screenshotSettled } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { openStoryboardEditor } from './_creationResourceTree.mjs'
import { leaveProjectIfOpen } from './_shell.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const outDir = process.env.PHASEC_WALK_OUT || '/tmp/phaseC-walk'
const tempRoot = makeTempDir('nomi-storyboard-phasec-')
const settingsDir = path.join(tempRoot, 'settings')
const projectsDir = path.join(tempRoot, 'projects')
const projectId = 'storyboard-phasec-walk'
const projectRoot = path.join(projectsDir, projectId)
const designId = 'phase-c-design'
fs.mkdirSync(path.join(projectRoot, '.nomi'), { recursive: true })
fs.mkdirSync(path.join(projectRoot, 'assets'), { recursive: true })
fs.mkdirSync(outDir, { recursive: true })
fs.mkdirSync(settingsDir, { recursive: true })
// 每张图尾巴上带自己的名字（PNG 结束标记之后的字节不影响解码），供应商收到的那份能认出是哪一张。
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const received = []
const provider = http.createServer(async (req, res) => {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  received.push(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'))
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ data: [{ url: `data:image/png;base64,${png.toString('base64')}` }] }))
})
await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve))
buildWalkCatalog(settingsDir, {
  version: 12,
  vendors: [{ key: 'ux-local', name: 'UX Local', enabled: true, baseUrlHint: `http://127.0.0.1:${provider.address().port}`, assetIngestion: { strategy: 'inline-base64', accepts: ['image'] }, authType: 'none', providerKind: 'openai-compatible', createdAt: '2026-09-03T00:00:00.000Z', updatedAt: '2026-09-03T00:00:00.000Z' }],
  models: [{
    vendorKey: 'ux-local', modelKey: 'nano-banana', labelZh: 'Nano Banana', kind: 'image', enabled: true,
    meta: { archetypeId: 'nano-banana', adapter: { state: 'verified', activeRevision: 'phase-c', publicationModes: ['text_to_image', 'image_edit'], modes: [{ taskKind: 'text_to_image', state: 'verified' }, { taskKind: 'image_edit', state: 'verified' }] } },
    createdAt: '2026-09-03T00:00:00.000Z', updatedAt: '2026-09-03T00:00:00.000Z',
  }],
  mappings: ['text_to_image', 'image_edit'].map((taskKind) => ({
    id: `phasec-${taskKind}`, vendorKey: 'ux-local', modelKey: 'nano-banana', taskKind, enabled: true, name: taskKind,
    create: {
      method: 'POST', path: '/v1/images/generations',
      body: { model: '{{model.modelKey}}', prompt: '{{request.prompt}}', image_urls: '{{request.params.image_urls}}' },
      response_mapping: { image_url: 'data.0.url' },
    },
    createdAt: '2026-09-03T00:00:00.000Z', updatedAt: '2026-09-03T00:00:00.000Z',
  })),
  apiKeysByVendor: {},
})

for (const name of ['library.png', 'hero.png', 'result.png', 'upload.png']) {
  fs.writeFileSync(path.join(projectRoot, 'assets', name), Buffer.concat([png, Buffer.from(name)]))
}
fs.writeFileSync(path.join(projectRoot, 'assets', 'upload.mp3'), Buffer.from('phase-c-audio-fixture'))
const url = (name) => `nomi-local://asset/${encodeURIComponent(projectId)}/assets/${name}`
const imageResult = (id, name) => ({ id, type: 'image', url: url(name), thumbnailUrl: url(name), createdAt: 1 })
const profile = {
  aspect: '9:16',
  dialogue: true,
  promptSkeleton: [
    { key: 'shotSize', label: 'storyboardEditor.promptSkeleton.segment.shotSize', kind: 'enum', options: ['远景', '全景', '中景', '近景', '特写'] },
    { key: 'emotion', label: 'storyboardEditor.promptSkeleton.segment.emotion', kind: 'enum', options: ['紧张', '温柔', '压抑', '轻松', '孤独'] },
  ],
}
const readSavedPlan = () => JSON.parse(fs.readFileSync(path.join(projectRoot, '.nomi', 'project.json'), 'utf8'))
  .payload.storyboardDesignsByDocumentId['doc-1'][0].plan
const plan = {
  title: 'Phase C 引用走查', profileKey: 'genre.short-drama', storyboardProfile: profile,
  anchors: [{ id: 'hero', kind: 'character', name: '主角', description: '短发，风衣', carrier: 'visual' }],
  shots: [{
    // 09-30 出站合同：@ 只往这一镜实际可收参考的槽（referenceBindings）写绑定；
    // 选 nano-banana edit 模使该镜拥有 image_ref 槽，并在提示词内打 @ 触发候选面板。
    index: 1, shotId: 'shot-1', shotKind: 'image', durationSec: 3, anchorIds: ['hero'],
    modelKey: 'nano-banana', modeId: 'edit',
    referenceBindings: { image_ref: [{ url: url('hero.png'), name: '主角', anchorId: 'hero' }] },
    prompt: '远景，雨夜中的主角', promptSegments: [{ key: 'shotSize', start: 0, end: 2 }],
  }, {
    index: 2, shotId: 'shot-2', shotKind: 'image', durationSec: 3, anchorIds: [],
    modelKey: 'nano-banana', modeId: 't2i', prompt: '纯文字镜头',
  }, {
    // 老项目：以前被冲掉参考的镜头，字里有图、参考栏没有。
    index: 3, shotId: 'shot-3', shotKind: 'image', durationSec: 3, anchorIds: [],
    modelKey: 'nano-banana', modeId: 'edit', prompt: `她走过@[asset:${encodeURIComponent(url('library.png'))}]门口`,
  }],
}
const nodes = [
  { id: 'hero-node', kind: 'character', categoryId: 'shots', title: '主角', prompt: '角色卡', position: { x: 0, y: 0 }, status: 'success', result: imageResult('hero-result', 'hero.png'), meta: { storyboardDesignId: designId, anchorId: 'hero', referenceSheet: true, frozen: { at: 1, by: 'user' } } },
  { id: 'result-node', kind: 'image', categoryId: 'shots', title: '某镜结果', prompt: '结果', position: { x: 300, y: 0 }, status: 'success', result: imageResult('result-1', 'result.png'), meta: {} },
]
const project = {
  id: projectId, name: 'Phase C 引用走查', version: 2, createdAt: 1, updatedAt: 1, savedAt: 1, revision: 1,
  lastKnownRootPath: projectRoot,
  payload: {
    workbenchDocuments: [{ id: 'doc-1', version: 1, title: '走查', updatedAt: 10, contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '一个人走进雨夜。' }] }] } }],
    activeDocumentId: 'doc-1', timeline: null,
    generationCanvas: { nodes, edges: [], selectedNodeIds: [], groups: [] },
    storyboardPlans: { 'doc-1': { plan, committed: false } },
    storyboardDesignsByDocumentId: { 'doc-1': [{ id: designId, documentId: 'doc-1', title: plan.title, plan, committed: false, status: 'draft', sourceDocumentUpdatedAt: 10, createdAt: 11, updatedAt: 12 }] },
  },
}
for (const file of [path.join(projectRoot, 'project.json'), path.join(projectRoot, '.nomi', 'project.json')]) fs.writeFileSync(file, JSON.stringify(project, null, 2))

const appInstance = await launchNomiApp({ name: 'storyboard-table-phasec', tempRoot, settingsDir, projectsDir, settleMs: 1200 })
const { app, win } = appInstance
const failures = []
const screenshots = []
let segmentInsidePromptBox = false
const snap = async (name) => { const target = path.join(outDir, name); await screenshotSettled(win, { path: target }); screenshots.push(target) }
const row = win.locator('[data-storyboard-editor="true"] [data-storyboard-row="1"]').first()

try {
  await win.evaluate(() => { for (const key of ['nomi:splash:v1', 'nomi:journey-tour:v1', 'nomi:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen') })
  const card = win.locator('[data-project-card]', { hasText: 'Phase C 引用走查' }).first()
  if (await card.isVisible().catch(() => false)) { await card.hover(); const button = card.getByText('继续创作', { exact: false }).first(); if (await button.isVisible().catch(() => false)) await button.click(); else await card.dblclick() }
  await clickOrFail(win.getByRole('button', { name: '创作', exact: true }), '切到创作页')
  await openStoryboardEditor(win, designId, '选中 Phase C 分镜')
  // 侧栏点中方案就直接进分镜页——摘要卡（「打开分镜 / 再次编辑」那一跳）已随 805096d41 删除。
  await expectVisible(win.locator('[data-storyboard-editor="true"]'), '分镜编辑器未渲染')
  await expectVisible(row, '走查镜头未渲染')

  // 1) 骨架段点击换预设；prompt 直接变更，range 只是可丢失标注。
  const segment = row.locator('[data-storyboard-prompt-segment="shotSize"]')
  await expectVisible(segment, '骨架段虚线入口未渲染')
  const promptBox = row.locator('[data-prompt-box="true"]')
  await expectVisible(promptBox, '提示词块缺少 data-prompt-box')
  segmentInsidePromptBox = await segment.evaluate((element) => Boolean(element.closest('[data-prompt-box="true"]')))
  if (!segmentInsidePromptBox) failures.push('骨架段不是 data-prompt-box 的后代：结构仍在提示词框外')
  await clickOrFail(segment, '打开骨架段预设菜单')
  const skeletonMenu = win.locator('[data-storyboard-prompt-menu="true"]')
  await expectVisible(skeletonMenu, '骨架段预设菜单未在 Portal 中打开')
  await snap('00-skeleton-menu.png')
  await clickOrFail(skeletonMenu.getByRole('button', { name: '特写', exact: true }), '把景别换成特写')
  await expectText(row.locator('.ProseMirror'), /特写/, '骨架预设没有改 prompt 文本')
  await expectText(row.locator('[data-storyboard-prompt-segment="shotSize"]'), /特写/, '骨架胶囊没有同步写回「特写」')
  await snap('00-skeleton-preset.png')

  const openAtMenu = async (targetRow, where) => {
    const editorBox = targetRow.locator('[data-prompt-box="true"] [contenteditable="true"]').first()
    await expectVisible(editorBox, `${where}：提示词输入框未渲染`)
    await editorBox.focus()
    await win.keyboard.press('End')
    await win.keyboard.type(' @', { delay: 30 })
  }

  // 2) 参考区 @ 入口 → 建议列表，证明当前参考/某镜结果/素材库分组存在。
  await openAtMenu(row, '打开参考区 @ 入口')
  const list = win.locator('[data-mention-list="true"]')
  await expectVisible(list, '@ 建议列表未弹出')
  await expectVisible(list.locator('[data-mention-group="current"]'), '当前参考组缺失')
  await expectVisible(list.locator('[data-mention-item^="shot-result:"]'), '某镜结果组缺失')
  await expectVisible(list.locator('[data-mention-item^="library:"]').first(), '素材库组缺失')
  await snap('01-at-picker-three-sources.png')

  // 3) 选某镜结果插入胶囊；再选素材库参考，顺序即文本出现顺序。
  await clickOrFail(list.locator('[data-mention-item^="shot-result:"]').first(), '插入某镜结果胶囊')
  await openAtMenu(row, '再次打开 @ 入口')
  await clickOrFail(win.locator('[data-mention-item^="library:"]', { hasText: 'library' }).first(), '插入素材库胶囊')
  await expectText(row.locator('.ProseMirror'), /主角|素材库参考|某镜结果/, '参考胶囊/提示词内容没有保留')
  // 挂上去的参考图**就是**素材：@ 插入的素材写进 referenceBindings，这一行没有任何东西可等。
  await expect(row.locator('[data-storyboard-frame]').first(), '挂了真实参考图的行不该说「等参考图」')
    .not.toHaveAttribute('data-storyboard-frame', 'waiting-refs')
  await snap('02-result-and-library-capsules.png')

  // 4) 走同一 @ 面板的 composer attachment 上传入口，等上传完成后候选出现，再插入。
  await openAtMenu(row, '打开上传入口')
  const uploadInput = list.locator('input[type="file"]')
  await uploadInput.setInputFiles(path.join(projectRoot, 'assets', 'upload.png'))
  // @ 面板是 tiptap Suggestion：候选只在 query 变化时重算（AssetMentionSuggestion.ts items()），
  // 开着的面板**不会**因为上传完成而刷新，所以「上传完 → 候选出现」只能靠**关掉再开**取证。
  const uploadList = win.locator('[data-mention-list="true"]')
  const uploadItem = uploadList.locator('[data-mention-item^="upload:"]').first()
  await expect.poll(async () => {
    await win.keyboard.press('Escape')
    await expect(uploadList).toBeHidden()
    // 删掉上次残留的孤立 '@' 再重新键入 '@'，确保 Suggestion 重新触发。
    await win.keyboard.press('Backspace')
    await openAtMenu(row, '重新打开上传后的 @ 入口')
    await expectVisible(uploadList, '上传后 @ 建议列表未弹出')
    return uploadItem.isVisible()
  }, { timeout: stationTimeout({ operations: 2 }), message: '上传完成后 @ 候选没有出现（关掉重开也没有）' }).toBe(true)
  await clickOrFail(uploadItem, '插入上传胶囊')
  await snap('03-upload-capsule.png')

  // 5) 文生图的镜头里 @ 选一张图：和点「+」一样换成改图，图进参考；撤回一次，字、图、方式一起回去。
  const noRefRow = win.locator('[data-storyboard-editor="true"] [data-storyboard-row="2"]').first()
  await expectVisible(noRefRow, '纯文字镜头未渲染')
  await expectCount(noRefRow.locator('[data-storyboard-ref-add="mention"]'), 0, '纯文字模式不应暴露 @ 入口')
  await expectVisible(noRefRow.locator('[data-storyboard-ref-add="switch-mode"] [data-asset-add-tile="true"]'), '有改图档的 t2i 行应只留切模式「+」')
  await openAtMenu(noRefRow, '在文生图的镜头里打 @')
  await expectVisible(list.locator('[data-mention-item^="shot-result:"]').first(), 't2i @ 候选列表未弹出')
  await clickOrFail(list.locator('[data-mention-item^="shot-result:"]').first(), '点击 t2i 下的 @ 候选')
  const textThumbs = noRefRow.locator('[data-storyboard-ref-thumb]')
  const switchedThumb = await proveProbe(textThumbs, '文生图的镜头里 @ 的图进了参考栏')
  await expect.poll(() => readSavedPlan().shots[1].modeId, { timeout: stationTimeout(), message: '放进图以后没有换成改图' }).toBe('edit')
  await snap('04-text-shot-takes-picture.png')
  await win.keyboard.press('ControlOrMeta+z')
  await expectAbsent(textThumbs, { provenBy: switchedThumb, message: '撤回以后参考栏里那张还在' })
  await expect.poll(() => readSavedPlan().shots[1].modeId, { timeout: stationTimeout(), message: '撤回以后没有换回文生图' }).toBe('t2i')

  // 6) 解绑：09-30 出站合同起 @ 绑定落在 shot.referenceBindings；删掉提示词里的 @ 胶囊，
  //    dropBindingsForUrls 同步从 referenceBindings 与参考缩略条撤掉它，而磁盘上的 assets/upload.png 仍在。
  await expect.poll(() => {
    const bindings = readSavedPlan().shots[0]?.referenceBindings?.image_ref ?? []
    return bindings.some((b) => b.url.includes('upload.png'))
  }, { timeout: stationTimeout(), message: '插入上传 @ 胶囊后 referenceBindings 未持久化 upload.png' }).toBe(true)
  const mentionChips = row.locator('[data-storyboard-mention-chip="true"]')
  const thumbs = row.locator('[data-storyboard-ref-thumb]')
  // 「主角」是自动引用连上的（参考卡出了图、字里有他的名字），另外三枚是刚才 @ 的。
  await expect(mentionChips, '提示词里应有 4 枚 @ 胶囊（主角 / 某镜结果 / 素材库 / 上传）').toHaveCount(4)
  await expect(thumbs, '参考栏应是原来那张加上 @ 选的三张').toHaveCount(4)
  const chipsBefore = 4
  const thumbsBefore = 4
  await snap('05-four-mention-chips.png')
  await clickOrFail(mentionChips.last(), '选中最后插入的上传胶囊')
  await win.keyboard.press('Backspace')
  await expect(mentionChips, '删胶囊后提示词里的 @ 胶囊没有少一枚').toHaveCount(chipsBefore - 1)
  await expect(row.locator('[data-storyboard-ref-thumb]'), '删 @ 胶囊后参考缩略条没有同步减少').toHaveCount(thumbsBefore - 1)
  await expect.poll(() => {
    const bindings = readSavedPlan().shots[0]?.referenceBindings?.image_ref ?? []
    return bindings.some((b) => b.url.includes('upload.png'))
  }, { timeout: stationTimeout(), message: '删 @ 后 referenceBindings 仍保留 upload.png（解绑未生效）' }).toBe(false)
  if (!fs.existsSync(path.join(projectRoot, 'assets', 'upload.png'))) failures.push('解绑应只移除绑定，却把素材源 upload.png 删了')
  await snap('06-unbound-reference.png')

  // 7) 再 @ 回来、改一个字，关掉重开：参考还是四张。然后生成，看供应商收到的那一份。
  await openAtMenu(row, '把刚删的图再 @ 回来')
  await clickOrFail(uploadList.locator('[data-mention-item^="library:"]', { hasText: 'upload.png' }).first(), '选刚才上传的那张')
  await win.keyboard.type('，雨停了')
  await expect(thumbs, '再 @ 一次，参考栏又是四张').toHaveCount(4)
  await expect.poll(() => {
    const shot = readSavedPlan().shots[0]
    return shot.prompt.includes('雨停了') ? shot.referenceBindings?.image_ref?.length : 0
  }, { timeout: stationTimeout(), message: '加参考和接着改的字没有一起存盘' }).toBe(4)
  await leaveProjectIfOpen(win, '关掉这个项目')
  await win.reload()
  await card.dblclick()
  await openStoryboardEditor(win, designId, '重开这份分镜')
  await expect(thumbs, '重开以后参考栏少了图').toHaveCount(4)
  await expect(mentionChips, '重开以后提示词里少了图').toHaveCount(4)
  await snap('07-reopened-four-references.png')

  // 8) 老项目那一镜：打开不改一个字。把带图的字粘进来，图进参考栏；删掉那枚图再撤销，参考栏也跟着。
  const oldRow = win.locator('[data-storyboard-editor="true"] [data-storyboard-row="3"]').first()
  const oldChips = oldRow.locator('[data-storyboard-mention-chip="true"]')
  const oldThumbs = oldRow.locator('[data-storyboard-ref-thumb]')
  await expect(oldChips, '老镜头字里原来那枚图还在').toHaveCount(1)
  console.log('老镜头存盘：', JSON.stringify(readSavedPlan().shots[2]))
  console.log('老镜头原样：', JSON.stringify(plan.shots[2]))
  expect(readSavedPlan().shots[2], '只是打开项目，不该改老镜头').toEqual(plan.shots[2])
  await clickOrFail(oldRow.locator('.ProseMirror'), '光标放进第 3 镜')
  await win.keyboard.press('ControlOrMeta+End')
  await win.keyboard.press('End')
  // 走合成事件，不碰这台电脑的剪贴板。
  await oldRow.locator('.ProseMirror').evaluate((box, html) => {
    const data = new DataTransfer()
    data.setData('text/html', html)
    box.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  }, `<p>跟着<span data-asset-mention="" data-kind="image" data-url="${url('result.png')}"></span></p>`)
  const pastedThumb = await proveProbe(oldThumbs, '粘进来的图在参考栏里')
  await oldRow.scrollIntoViewIfNeeded()
  await snap('08-pasted-picture-is-reference.png')
  const savedReferences = () => (readSavedPlan().shots[2].referenceBindings?.image_ref ?? []).map((binding) => [binding.url, binding.name])
  await expect.poll(savedReferences, { timeout: stationTimeout(), message: '粘进来的图没有存进参考' }).toEqual([[url('result.png'), nodes[1].title]])
  await win.keyboard.press('Backspace')
  await expectAbsent(oldThumbs, { provenBy: pastedThumb, message: '删掉字里那枚图，参考栏也少一张' })
  await expect.poll(savedReferences, { timeout: stationTimeout(), message: '删掉的图还存在参考里' }).toEqual([])
  await win.keyboard.press('ControlOrMeta+z')
  await expect(oldChips, '撤销以后字里的图回来').toHaveCount(2)
  await expect(oldThumbs, '撤销以后参考栏也回来').toHaveCount(1)
  await snap('09-undo-brings-reference-back.png')
  await expect.poll(savedReferences, { timeout: stationTimeout(), message: '撤销回来的图没有存进参考' }).toEqual([[url('result.png'), nodes[1].title]])

  await clickOrFail(row.getByRole('button', { name: '生成镜 1' }), '生成第 1 镜')
  await expect(row.locator('[data-storyboard-frame]').first(), '第 1 镜没有出图').toHaveAttribute('data-storyboard-frame', 'done', { timeout: stationTimeout({ operations: 2 }) })
  const sent = received.map((body) => (body.image_urls ?? []).map((image) => Buffer.from(String(image).split(',').pop(), 'base64').subarray(png.length).toString('utf8')))
  if (JSON.stringify(sent) !== JSON.stringify([['hero.png', 'result.png', 'library.png', 'upload.png']])) failures.push(`供应商该收到一次、四张图，实收 ${JSON.stringify(sent)}`)
  await snap('10-generated.png')

  // 出过图的文生图镜头：不换方式，图不留在字里，参考那一行说一句为什么。
  await clickOrFail(noRefRow.getByRole('button', { name: '生成镜 2' }), '生成第 2 镜')
  await expect(noRefRow.locator('[data-storyboard-frame]').first(), '第 2 镜没有出图').toHaveAttribute('data-storyboard-frame', 'done', { timeout: stationTimeout({ operations: 2 }) })
  await openAtMenu(noRefRow, '在出过图的文生图镜头里打 @')
  await clickOrFail(list.locator('[data-mention-item^="shot-result:"]').first(), '选一张图')
  await expectText(noRefRow.locator('[role="alert"]'), new RegExp(nodes[1].title), '图没留下，也没说为什么')
  await expectCount(noRefRow.locator('[data-storyboard-mention-chip="true"]'), 0, '放不下的图还留在字里')
  expect(readSavedPlan().shots[1].modeId, '出过图的镜头不该换方式').toBe('t2i')
  await snap('11-refused-picture-says-why.png')

  // 9) 把顺序证据留给纯转换器测试/回执：当前文本包含按出现顺序的内部 marker。
  const promptText = await row.locator('.ProseMirror').textContent()
  if (!promptText?.includes('特写')) failures.push(`prompt 顺序走查末态未保留文本：${promptText}`)
} catch (error) {
  failures.push(`走查中断：${error?.message || error}`)
  await snap('99-failure.png').catch(() => {})
} finally {
  await Promise.race([app.close().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 8000))])
  await appInstance.close()
  provider.close()
}

const report = [
  '# Phase C walk',
  '',
  `result: ${failures.length ? 'failed' : 'passed'}`,
  `screenshots: ${screenshots.join(', ')}`,
  'covers: @ picker/current/shot-result/library/upload, insert capsule, a text-to-image shot switches to edit mode when a picture is @-ed and back on undo (a finished one refuses it and says why), skeleton preset, unbind by deleting the @ chip, references survive reopen and reach the provider, a picture pasted into the words (or brought back by undo) becomes a reference, old shots open untouched.',
  'order evidence: promptMentions + storyboardPlan conversion tests assert first @ occurrence -> anchorIds -> edge.order.',
  `skeleton DOM: segment is ${segmentInsidePromptBox ? '' : 'not '}a descendant of [data-prompt-box="true"] (decoration is rendered inside .ProseMirror).`,
  failures.length ? `failures: ${failures.join(' | ')}` : 'failures: none',
].join('\n')
fs.writeFileSync(path.join(outDir, 'report.md'), `${report}\n`)
console.log(report)
if (failures.length) process.exit(1)
