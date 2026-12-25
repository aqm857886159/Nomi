// Experiment only. The normal visual spec keeps its approved images and tolerances.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { REPO_ROOT } from './labStates.mjs'

export const labOut = path.join(REPO_ROOT, 'artifacts/lab-linux')
export const sampleIds = [
  'v4-intervention-plan',
  'v4-intervention-plan-en',
  'v4-intervention-plan-dark',
  'v4-intervention-plan-en-dark',
  'v4-panel-question-light',
  'v4-intervention-question-four-mixed',
  'sbb-b2-01-dialog',
  'sbb-b2-06-dialog-narrow',
  'sbb-b5-02-rows-narrow',
  'sb-row-16-script-source-original',
  'inspector-01-film',
  'inspector-02-clip',
  'inspector-03-text',
  'menu-02-transition',
  'picker-01-dissolve',
  'canvas-frame-02-filled',
  'composer-bar-v1-image-dark',
  'composer-bar-v1-video',
  'pf-image-failed',
  'pf-import-progress',
]

export async function sampleObservation(shot, state, mode) {
  const name = state.id
  let change
  if (name === 'v4-intervention-plan' && mode === 'color') {
    const button = shot.getByRole('button', { name: /生成\s*3\s*镜/ })
    change = await button.evaluate((el) => {
      const before = getComputedStyle(el).backgroundColor
      el.style.setProperty('transition', 'none', 'important')
      el.style.setProperty('background-color', '#dd0055', 'important')
      void el.offsetWidth
      return { before, after: getComputedStyle(el).backgroundColor }
    })
    assert.notEqual(change.before, change.after)
  }
  if (name === 'v4-intervention-plan' && mode === 'spacing') {
    const button = shot.getByRole('button', { name: /改一下/ })
    change = await button.evaluate((el) => {
      const row = el.parentElement
      const gap = Number.parseFloat(getComputedStyle(row).columnGap) || 0
      const before = row.getBoundingClientRect().width
      const x = el.getBoundingClientRect().x
      row.style.setProperty('column-gap', (gap + 2) + 'px', 'important')
      return { gap, newGap: Number.parseFloat(getComputedStyle(row).columnGap), before, after: row.getBoundingClientRect().width, movedBy: el.getBoundingClientRect().x - x }
    })
    assert.equal(change.newGap - change.gap, 2)
  }
  const probe = await shot.evaluate((root, wrap) => {
    function boxes(text) {
      const range = document.createRange()
      range.selectNodeContents(text)
      return new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.y))).size
    }
    const texts = []
    const iter = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let t = iter.nextNode(); t; t = iter.nextNode()) {
      if (/\p{Script=Han}/u.test(t.textContent) && boxes(t)) texts.push(t)
    }
    let mutation = null
    if (wrap) {
      const t = texts.find((item) => item.textContent.includes('群里让人先看'))
      if (!t) throw Error('Long answer was not rendered')
      const from = boxes(t)
      for (let i = 0; i < 32 && boxes(t) === from; i++) t.appendData('也可以留一份。')
      mutation = { from, to: boxes(t) }
    }
    return { mutation, width: root.clientWidth, lines: texts.map((t) => ({ text: t.textContent, lines: boxes(t) })) }
  }, name === 'v4-intervention-question-four-mixed' && mode === 'wrap')
  if (probe.mutation) assert.equal(probe.mutation.to, probe.mutation.from + 1)
  mkdirSync(path.join(labOut, 'text'), { recursive: true })
  writeFileSync(path.join(labOut, 'text', name + '.json'), JSON.stringify({ ...probe, change }) + '\n')
}
