// #277 回归门（原 F15 冻结门走查反转）：只要出过定妆图，不点「定妆」也直接放行下游镜头；
// 还没出图的参考卡，在规划层（报价前）就补进第 1 波（或上游不可用时标 missing-upstream）。
//
// 跑：pnpm run build && node tests/ux/f15-freeze-gate.walk.mjs
import { launchNomiApp, closeNomiApp } from './_launchApp.mjs'
import { newProjectEntry } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'

async function seedCanvas(win, { withResult }) {
  return win.evaluate((ready) => {
    const store = window.__nomiCanvasStore
    if (!store) throw new Error('__nomiCanvasStore 未暴露（没 build / 画布没挂 / __nomiE2E 没置）')
    const anchor = {
      id: 'anchor-便利店', kind: 'scene', title: '便利店', position: { x: 100, y: 120 }, prompt: '便利店内景',
      categoryId: 'scene', meta: { referenceSheet: true },
      ...(ready ? { result: { id: 'r-便利店', type: 'image', url: 'https://example.com/store.png', createdAt: Date.now() } } : {}),
    }
    const shot = { id: 'shot-1', kind: 'video', title: '镜头 1', position: { x: 500, y: 120 }, prompt: '主角走进便利店', categoryId: 'shots' }
    const edge = { id: 'e1', source: 'anchor-便利店', target: 'shot-1', mode: 'style_ref' }
    store.getState().restoreSnapshot({ nodes: [anchor, shot], edges: [edge], selectedNodeIds: [], groups: [] })
    return { anchorId: anchor.id, shotId: shot.id }
  }, withResult)
}

async function planForShot(win, shotId) {
  return win.evaluate((id) => {
    const build = window.__nomiPlanGenerationScope
    if (typeof build !== 'function') throw new Error('__nomiPlanGenerationScope 未暴露')
    const store = window.__nomiCanvasStore.getState()
    const plan = build('group', [id], { nodes: store.nodes, edges: store.edges })
    const blocked = plan.blocked.find((b) => b.nodeId === id)
    return {
      reason: blocked?.reason ?? null,
      waves: plan.waves,
      inWaves: plan.waves.some((w) => w.includes(id)),
    }
  }, shotId)
}

let handle = null
try {
  console.log('═══ #277 有图免定妆走查（零额度）═══')
  handle = await launchNomiApp({ name: 'f15-freeze' })
  const win = handle.win

  await win.evaluate(() => localStorage.setItem('__nomiE2E', '1'))
  await newProjectEntry(win).click({ timeout: stationTimeout({ operations: 2 }) })
  await win.waitForTimeout(1200)
  await win.getByRole('button', { name: '生成', exact: true }).first().click({ timeout: 8000 })
  let hasStore = false
  for (let i = 0; i < 20; i++) {
    hasStore = await win.evaluate(() => Boolean(window.__nomiCanvasStore)).catch(() => false)
    if (hasStore) break
    await win.waitForTimeout(500)
  }
  if (!hasStore) throw new Error('store 未暴露：确认已 build、已进生成区、__nomiE2E 已置')

  const { anchorId, shotId } = await seedCanvas(win, { withResult: true })
  const readyPlan = await planForShot(win, shotId)
  if (readyPlan.reason !== null || !readyPlan.inWaves) {
    throw new Error(`有图未定妆不应拦截镜头 1，实得 ${JSON.stringify(readyPlan)}`)
  }
  console.log('✓ ① 有图未定妆：镜头 1 直接入波放行', JSON.stringify(readyPlan))

  await seedCanvas(win, { withResult: false })
  const missingPlan = await planForShot(win, shotId)
  if (missingPlan.waves.length !== 2 || missingPlan.waves[0][0] !== anchorId || missingPlan.waves[1][0] !== shotId) {
    throw new Error(`锚无图应在规划层补进第 1 波，实得 ${JSON.stringify(missingPlan)}`)
  }
  console.log('✓ ② 锚无图：规划层自动补进第 1 波、镜头 1 排第 2 波', JSON.stringify(missingPlan))

  await closeNomiApp(handle.app)
  console.log('NO-FREEZE WALK DONE')
} catch (err) {
  console.log('✗ FATAL:', err?.message || err)
  if (handle) await closeNomiApp(handle.app).catch(() => {})
  process.exit(1)
}
