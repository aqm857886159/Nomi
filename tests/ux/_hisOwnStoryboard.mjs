// 他自己在创作页新建一份分镜、一镜一镜打字、点「放到画布」：全程鼠标键盘，不经助手起草，也不往存储里塞数据。
import { DEFAULT_TIMEOUT_MS, clickOrFail, expect } from './_assert.mjs'
import { ensureCreationResourceTree } from './_creationResourceTree.mjs'
import { switchWorkspace } from './_shell.mjs'
import { openCanvas, readProject } from './agent-runtime-walk-support.mjs'

/**
 * `project()` 读存盘里的项目；`written` 在写完、还没放到画布时叫一次（拍图用）。
 * 回来时已经在画布上，`cardOf(第几镜，从 0 数)` 读这一镜自己的那张卡。
 */
export async function writeHisOwnStoryboard(win, projectId, shots, { written } = {}) {
  const project = async () => (await readProject(win, projectId)).payload
  await switchWorkspace(win, 'creation', '去创作页')
  await ensureCreationResourceTree(win, '创作页')
  const documentId = (await project()).workbenchDocuments[0].id
  await win.locator(`[data-document-row="${documentId}"]`).hover()
  await clickOrFail(win.locator(`[data-add-storyboard="${documentId}"]`), '文稿这一行的「新建分镜」')
  const editor = win.locator('[data-storyboard-editor="true"]:visible')
  await expect(editor, '分镜表打开').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  for (const [index, words] of shots.entries()) {
    const row = editor.locator(`[data-storyboard-row="${index + 1}"]`)
    // 新建的分镜自带两行，再多的自己加。
    if (index >= 2) await clickOrFail(editor.locator('[data-storyboard-add-shot="true"]'), '「加一镜」')
    const box = row.locator('[data-storyboard-prompt-block] [contenteditable="true"]').first()
    await clickOrFail(box, `第 ${index + 1} 镜的提示词框`)
    await win.keyboard.type(words, { delay: 10 })
    await expect(box).toHaveText(words)
  }
  const design = async () => ((await project()).storyboardDesignsByDocumentId?.[documentId] ?? [])
    .find(entry => entry.plan.shots.some(shot => shot.prompt === shots.at(-1)))
  await expect.poll(async () => (await design())?.plan.shots.map(shot => shot.prompt),
    { timeout: DEFAULT_TIMEOUT_MS, message: '写的几镜存进项目' }).toEqual(shots)
  const his = await design()
  await written?.()

  await clickOrFail(win.locator(`[data-place-storyboard="${his.id}"]`), '「放到画布」')
  const cardOf = async index => (await project()).generationCanvas.nodes
    .find(node => node.meta?.storyboardDesignId === his.id && node.meta?.shotId === his.plan.shots[index].shotId)
  await expect.poll(async () => Boolean(await cardOf(shots.length - 1)),
    { timeout: DEFAULT_TIMEOUT_MS, message: '最后一镜在画布上有了自己的卡' }).toBe(true)
  await openCanvas(win)
  return { his, cardOf }
}
