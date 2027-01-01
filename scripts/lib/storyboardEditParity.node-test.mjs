import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { checkStoryboardEditParity, findStoryboardUiEditFunctions } from './storyboardEditParity.mjs'

describe('分镜表改法 ↔ 助手能力对齐门岗（#464 条 6）', () => {
  it('能从分镜表 UI 源码里扫出所有传入 editPlan / editHere / onChange 的改法函数', () => {
    const sample = `
      const onAdd = () => editPlan(latest => addShot(latest))
      const onInsert = () => editHere((latest, pos) => insertShotAt(latest, pos + 1))
      const onMystery = () => editPlan(latest => brandNewTableEdit(latest))
    `
    assert.deepEqual(findStoryboardUiEditFunctions(sample).map((hit) => hit.name), [
      'addShot',
      'insertShotAt',
      'brandNewTableEdit',
    ])
  })

  it('阳性对照：分镜表多出一种助手没有的改法时，检查必红', async () => {
    const result = await checkStoryboardEditParity({
      extraUiFiles: [{
        file: 'src/workbench/creation/storyboard/FakeEditor.tsx',
        source: 'const onSplit = () => editPlan(latest => reverseAllShots(latest))',
      }],
    })
    assert.ok(result.violations.some((msg) => msg.includes('reverseAllShots')))
  })

  it('阳性对照：登记指向不存在的动词或不存在的字段时，检查必红', async () => {
    const result = await checkStoryboardEditParity({
      overrideParityMap: {
        moveShot: { verb: 'nonexistent_verb', field: 'move' },
      },
    })
    assert.ok(result.violations.some((msg) => msg.includes('moveShot')))
  })

  it('真仓库核对：分镜表里人能做的每一种改法，助手工具面里都有对应动词和字段', async () => {
    const result = await checkStoryboardEditParity()
    assert.deepEqual(result.violations, [])
  })
})
