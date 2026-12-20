import { makeTempDir } from '../../scripts/_test-temp.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import ts from 'typescript'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import * as support from './agent-runtime-walk-support.mjs'

const folders = []
let previousExitCode
let previousArgv

beforeEach(() => {
  previousExitCode = process.exitCode
  previousArgv = process.argv
  process.argv = ['node', 'walk']
  process.exitCode = undefined
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  process.exitCode = previousExitCode
  process.argv = previousArgv
  vi.restoreAllMocks()
  for (const folder of folders.splice(0)) fs.rmSync(folder, { recursive: true, force: true })
})

function report() {
  const outputDir = makeTempDir('nomi-walk-report-test-')
  folders.push(outputDir)
  return { outputDir, name: 'cleanup-contract' }
}

function finalizer() {
  expect(typeof support.finalizeRuntimeWalk, 'Walk cleanup failures must be recorded as failed evidence').toBe('function')
  return support.finalizeRuntimeWalk
}

function closer() {
  expect(typeof support.stopRuntimeApp, 'The owned Electron process must terminate, even when close rejects').toBe('function')
  return support.stopRuntimeApp
}

describe('walk evidence finalization', () => {
  test('a real unexpected local request after the body checkpoint still makes final evidence fail', async () => {
    const walk = await support.createRuntimeWalk('cleanup-contract')
    folders.push(walk.report.tempRoot, walk.outputDir)
    walk.fixture.assertClean()
    const unexpected = await fetch(`${walk.fixture.baseURL}/unexpected-after-checkpoint`)
    expect(unexpected.status).toBe(400)
    await walk.finish()
    expect(walk.report.result).toBe('failed')
    expect(walk.report.error).toBeTruthy()
    expect(process.exitCode).toBe(1)
  })
  test('records a failed close, still closes the fixture and writes a failed report', async () => {
    const value = report()
    const order = []
    await finalizer()(value, {
      cleanup: [() => { order.push('app'); throw new Error('close failed') }, () => { order.push('fixture') }],
      collect: () => ({ textRequests: 2 }),
    })
    expect(order).toEqual(['app', 'fixture'])
    expect(process.exitCode).toBe(1)
    expect(JSON.parse(fs.readFileSync(path.join(value.outputDir, 'report.json'), 'utf8')))
      .toMatchObject({ result: 'failed', error: expect.stringContaining('close failed'), textRequests: 2 })
  })

  test('keeps the original failure and every later cleanup failure', async () => {
    const value = report()
    await finalizer()(value, {
      error: new Error('approval failed'),
      cleanup: [async () => { throw new Error('close failed') }, () => { throw new Error('credential cleanup failed') }],
    })
    expect(value.result).toBe('failed')
    for (const message of ['approval failed', 'close failed', 'credential cleanup failed']) expect(value.error).toContain(message)
    expect(process.exitCode).toBe(1)
  })

  test('collects evidence only after cleanup and does not mark an evidence read failure as passed', async () => {
    const order = []
    const value = report()
    await finalizer()(value, {
      cleanup: [() => { order.push('cleanup') }],
      collect: () => { order.push('collect'); throw new Error('cannot read source') },
    })
    expect(order).toEqual(['cleanup', 'collect'])
    expect(value).toMatchObject({ result: 'failed', error: expect.stringContaining('cannot read source') })
  })

  test('writes a passed report only after successful cleanup and evidence collection', async () => {
    const value = report()
    await finalizer()(value, { cleanup: [async () => {}], collect: () => ({ temporaryCredentialRemoved: true }) })
    expect(value).toMatchObject({ result: 'passed', temporaryCredentialRemoved: true })
    expect(value.error).toBeUndefined()
    expect(process.exitCode).toBeUndefined()
  })
})

test.each(['agent-runtime-walk-support.mjs', 'agent-runtime-provider.walk.mjs'])('%s pins the actual built renderer, not inherited development servers', (file) => {
  const text = fs.readFileSync(new URL(file, import.meta.url), 'utf8')
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  let env
  const fileChecks = []
  const walk = (node) => {
    if (ts.isCallExpression(node) && node.expression.getText(source) === 'launchNomiApp') {
      const options = node.arguments[0]
      const property = options.properties.find((item) => item.name?.getText(source) === 'env')
      // 只读**字面写死**的那几把钥匙：`env` 里后来多了按供应商展开的 `...(cond ? {…} : {…})`，
      // 展开元素没有 `name`，原来的 `.map` 在它上面直接 TypeError——这条测试从那天起红的是自己，不是被测物。
      env = Object.fromEntries(property.initializer.properties
        .filter((item) => ts.isPropertyAssignment(item) && ts.isStringLiteralLike(item.initializer))
        .map((item) => [item.name.getText(source), item.initializer.text]))
    }
    if (ts.isCallExpression(node) && node.expression.getText(source) === 'win.url().startsWith') {
      let parent = node.parent
      let conditional = false
      while (parent && !ts.isFunctionLike(parent)) {
        conditional ||= ts.isIfStatement(parent)
        parent = parent.parent
      }
      fileChecks.push({ prefix: node.arguments[0].text, conditional })
    }
    ts.forEachChild(node, walk)
  }
  walk(source)
  expect(env).toMatchObject({ NOMI_RENDERER_URL: '', VITE_DEV_SERVER_URL: '', NOMI_DESKTOP_DEV: '' })
  expect(fileChecks).toEqual([{ prefix: 'file:', conditional: false }])
})

test('vertical spine closes the visible settings dialog before opening Agent menus', () => {
  const runner = fs.readFileSync(new URL('./agent-vertical-spine-m0-m5.red.e2e.mjs', import.meta.url), 'utf8')
  expect(runner).toMatch(/closeSettingsOverlayThroughVisibleUi/)
  expect(runner).toMatch(/dialog\.locator\('\[data-settings-close\]'\)/)
  expect(runner).toMatch(/overlay\.waitFor\(\{ state: 'hidden'/)
  const closeCall = runner.indexOf('await closeSettingsOverlayThroughVisibleUi(win)')
  const agentSelection = runner.indexOf("currentStep = 'M3.select-skill-and-model'")
  expect(closeCall).toBeGreaterThan(-1)
  expect(closeCall).toBeLessThan(agentSelection)
  expect(runner).not.toMatch(/keyboard\.press\('Escape'\)/)
})

test('vertical spine waits for each natural Agent turn terminal before sending the next turn', () => {
  const runner = fs.readFileSync(new URL('./agent-vertical-spine-m0-m5.red.e2e.mjs', import.meta.url), 'utf8')
  expect(runner).toMatch(/waitForAgentTurnTerminal\(panel, turn\.user\)/)
  // v4 没有 per-item 的 turn id：回合终点由 composer 的运行态判定，终态写在助手文本 / 错误条上。
  expect(runner).toMatch(/const TURN_RUNNING = `\$\{COMPOSER\}\[data-mode="running"\]`/)
  expect(runner).toMatch(/TURN_RUNNING\)\.waitFor\(\{ state: 'hidden'/)
  expect(runner).toMatch(/block === 'errorbar' \? 'failed' : await terminal\.getAttribute\('data-status'\)/)
  expect(runner).toMatch(/waitForAgentTurnSettled\(panel\)/)
  const terminalWait = runner.indexOf('waitForAgentTurnTerminalOrPendingProposal(panel, turn.user)')
  expect(runner).toMatch(/terminalStatus !== 'complete'.*throw new Error/)
  const nextTurnEvidence = runner.indexOf('steps.push({ id: `M3.${turn.turn}.natural-user-turn`')
  expect(terminalWait).toBeGreaterThan(-1)
  expect(nextTurnEvidence).toBeGreaterThan(terminalWait)
  // 旧面板的 per-item 挂点一个都不许留下——留着就是一条只报「元素找不到」的死选择器。
  expect(runner).not.toMatch(/data-agent-item-kind=/)
  expect(runner).not.toMatch(/data-agent-turn-id=/)
})

test('vertical spine handles R2 proposal pending by visibly denying before the R3 change of mind', () => {
  const runner = fs.readFileSync(new URL('./agent-vertical-spine-m0-m5.red.e2e.mjs', import.meta.url), 'utf8')
  expect(runner).toMatch(/waitForAgentTurnTerminalOrPendingProposal\(panel, turn\.user\)/)
  // v4：待决就是介入槽本身在不在（槽只在有 pending 时渲染），没有第二个 approval-state 属性。
  expect(runner).toMatch(/const pending = panel\.locator\(APPROVAL_CARD\)/)
  expect(runner).toMatch(/denyPendingProposalForRevision\(panel\)/)
  expect(runner).toMatch(/turn\.turn !== 'R2'/)
  expect(runner).toMatch(/M3\.R2\.pending-proposal-denied/)
  // 拒绝必须走完两下：先「不要」摊开原因，再「确认不要」才真的回给宿主。
  expect(runner).toMatch(/INTERVENTION_REJECT/)
  expect(runner).toMatch(/INTERVENTION_CONFIRM_REJECT/)
  expect(runner).toMatch(/turn\.turn === 'R2' && terminalStatus === 'interrupted'/)
  expect(runner).not.toMatch(/if \(turn\.turn !== 'R2'\)[\s\S]{0,240}resolveTool\([^\n]+true/)
})

test('vertical spine captures only redacted Agent failure diagnostics', () => {
  const runner = fs.readFileSync(new URL('./agent-vertical-spine-m0-m5.red.e2e.mjs', import.meta.url), 'utf8')
  expect(runner).toMatch(/agentFailureEvidence\(win\)/)
  // v4 的失败是一条错误条（人话原因 + 一个动作）；旧的 error-code / message-category 属性已随旧面板删除，
  // 所以证据里剩下的每一段用户可见文本都必须先过脱敏。
  expect(runner).toMatch(/panel\.locator\(ERROR_BAR\)/)
  expect(runner).toMatch(/reason: redactDiagnosticText\(await failure\.innerText\(\)/)
  expect(runner).toMatch(/const lastUserText = redactDiagnosticText\(/)
  expect(runner).toMatch(/api\[_ -\]\?key\|token\|secret\|authorization\|bearer/)
  expect(runner).not.toMatch(/agentFailure[\s\S]{0,220}item\.message/)
})

test('vertical spine reopens the persisted project through the visible library after cold restart', () => {
  const runner = fs.readFileSync(new URL('./agent-vertical-spine-m0-m5.red.e2e.mjs', import.meta.url), 'utf8')
  expect(runner).toMatch(/reopenProjectThroughVisibleLibrary\(win, projectId, initial\.name, projectDir, changed\.revision\)/)
  expect(runner).toMatch(/readback\.revision < changed\.revision/)
  expect(runner).toMatch(/\.nomi-library-page/)
  expect(runner).toMatch(/data-project-card=\"true\"/)
  expect(runner).toMatch(/继续创作\|Continue creating/)
  expect(runner).toMatch(/projectId=\$\{encodeURIComponent\(id\)\}/)
  expect(runner).toMatch(/getByRole\('button', \{ name: '创作', exact: true \}\)/)
  expect(runner).toMatch(/locator\('\[data-storyboard-card\]'\)/)
  expect(runner).toMatch(/\.workbench-shell__workspace:not\(\[hidden\]\)/)
  expect(runner).toMatch(/data-workspace-mode.*creation/)
  expect(runner).toMatch(/storyboardCards\.first\(\)\.waitFor\(\{ state: 'visible'/)
  expect(runner).toMatch(/getByRole\('button', \{ name: \/打开分镜\|再次编辑\|Open storyboard\|Edit again\/i \}\)/)
  expect(runner).toMatch(/openButton\.isVisible\(\)/)
  expect(runner).not.toMatch(/const openStoryboard = win\.getByRole\('button'/)
  expect(runner).toMatch(/searchParams\.get\('step'\) === 'storyboard'/)
  expect(runner).toMatch(/data-storyboard-editor=\"true\"/)
  expect(runner).toMatch(/data-storyboard-row=\"2\"/)
  expect(runner).toMatch(/reopened\.revision/)
  expect(runner).toMatch(/waitForAgentTurnTerminal\(restartedPanel, resumeTurn\.user\)/)
  expect(runner).not.toMatch(/const restartedPanel = win\.locator\(AGENT_PANEL\)\.first\(\)\n    await restartedPanel\.waitFor/)
})

test('the resident shell keeps the surface identity anchors every walkthrough scopes by', () => {
  // 空态那两个挂点（data-agent-empty-state / -cta）随 v4 接线删了：v4 的空面板就是一条空对话流 +
  // composer，没有第九个「空状态」积木。这里改钉**外壳身份**——它是所有走查作用域的根据，
  // 丢一个就会让整批走查报「面板没渲染」而实际是选择器过期。
  const shellSource = fs.readFileSync(new URL('../../src/workbench/ai/ProjectAgentResidentShell.tsx', import.meta.url), 'utf8')
  const threadMenuSource = fs.readFileSync(new URL('../../src/workbench/ai/resident/ResidentThreadMenu.tsx', import.meta.url), 'utf8')
  // 外壳换成一棵稳定树（react-reverse-portal）后，展开 / 收起不再是两个分支、而是同一个根上互斥的两枚锚点：
  // 展开只发 data-agent-panel="true"（AGENT_PANEL），收起只发 data-agent-collapsed="true"（COLLAPSED_SHELL）。
  // 两枚同时在、或收起时还挂着面板锚点，走查的「面板开着 / 收起了」就会互相误判，所以把互斥写死在这里。
  for (const anchor of [
    'data-agent-resident="true"',
    "data-agent-panel={collapsed ? undefined : 'true'}",
    'data-agent-surface={surface}',
    "data-agent-collapsed={collapsed ? 'true' : undefined}",
    'data-agent-approval-mode={actions.permission}',
    '<ResidentThreadMenu',
    'data-agent-error="true"',
  ]) {
    expect(shellSource, `resident shell 必须继续发出 ${anchor}`).toContain(anchor)
  }
  expect(threadMenuSource, 'resident thread menu 必须继续发出 data-agent-thread-menu="true"').toContain('data-agent-thread-menu="true"')
})

test('every panel selector lives in the shared support module, not hand-copied into walks', async () => {
  const support = await import('./agent-runtime-walk-support.mjs')
  expect(support.APPROVAL_CARD).toBe('[data-v4-block="intervention"]')
  expect(support.COMPOSER_INPUT).toBe('[data-v4-control="input"]')
  expect(support.COMPOSER_SEND).toBe('[data-v4-control="send"]')
  expect(support.INTERVENTION_CONFIRM).toBe('[data-v4-control="confirm"]')
  expect(support.INTERVENTION_REJECT).toBe('[data-v4-control="slot-dismiss"]')
  expect(support.INTERVENTION_CONFIRM_REJECT).toBe('[data-v4-control="confirm-reject"]')
  expect(support.COMPOSER_STOP).toContain('[data-mode="running"]')
  expect(typeof support.waitForV4TurnIdle).toBe('function')
})

describe('Agent 输入框占位的读出口：占位是空段落 ::before 画出来的字，不是 placeholder 属性', () => {
  // 只会回答「有没有空段落、它的 ::before 画了什么」的输入框替身；evaluate 里跑的，就是 helper 真正发给页面的那段读取。
  const inputWith = (emptyParagraph, painted) => ({
    evaluate: async (read) => {
      vi.stubGlobal('getComputedStyle', () => ({ content: painted }))
      try { return read({ querySelector: (selector) => (selector === '.is-editor-empty' ? emptyParagraph : null) }) } finally { vi.unstubAllGlobals() }
    },
  })

  // 替身文字特意不用词典里的任何一句：测试不抄界面文案（check:test-copy-literals）。
  const PAINTED = 'ghost text painted by css'

  test('空编辑器：读到 ::before 画出来的那一句（去掉 content 外面的引号）', async () => {
    expect(await support.composerPlaceholder(inputWith({}, `"${PAINTED}"`))).toBe(PAINTED)
    expect(typeof support.expectComposerPlaceholder).toBe('function')
  })

  test('框里有字（没有空段落，占位不画）：读到 null', async () => {
    expect(await support.composerPlaceholder(inputWith(null, `"${PAINTED}"`))).toBeNull()
  })

  test('样式丢了（空段落和 data-placeholder 都在，但 ::before 什么也没画）：读到 null，不被属性骗绿', async () => {
    expect(await support.composerPlaceholder(inputWith({ getAttribute: () => PAINTED }, 'none'))).toBeNull()
    expect(await support.composerPlaceholder(inputWith({}, 'normal'))).toBeNull()
  })
})

function ownedApp(close) {
  const child = Object.assign(new EventEmitter(), { exitCode: null, signalCode: null })
  child.kill = vi.fn((signal) => {
    child.signalCode = signal
    queueMicrotask(() => child.emit('exit', null, signal))
    return true
  })
  return { child, app: { process: () => child, close: () => close(child) } }
}

describe('owned Electron teardown', () => {
  test('a normal exit does not kill the process', async () => {
    const { app, child } = ownedApp(async (process) => { process.exitCode = 0 })
    await closer()(app)
    expect(child.kill).not.toHaveBeenCalled()
  })

  test('a failed close terminates only its owned child but still rejects the original failure', async () => {
    const failure = new Error('Electron close rejected')
    const { app, child } = ownedApp(async () => { throw failure })
    await expect(closer()(app)).rejects.toBe(failure)
    expect(child.kill).toHaveBeenCalledExactlyOnceWith('SIGKILL')
    expect(child.listenerCount('exit')).toBe(0)
  })

  test('a resolved close without process exit is not cold-restoration evidence', async () => {
    const { app, child } = ownedApp(async () => {})
    await expect(closer()(app)).rejects.toThrow('terminated process')
    expect(child.kill).toHaveBeenCalledExactlyOnceWith('SIGKILL')
  })

  test('a failed owned-process termination preserves both failures and their cause chain', async () => {
    const failure = new Error('Electron close rejected')
    const { app, child } = ownedApp(async () => { throw failure })
    child.kill.mockReturnValue(false)
    const rejected = await closer()(app).catch((error) => error)
    expect(rejected).toBeInstanceOf(AggregateError)
    expect(rejected.errors[0]).toBe(failure)
    expect(rejected.errors[1].message).toBe('Could not terminate the owned Electron process')
    expect(rejected.errors[1].cause).toBe(failure)
    expect(rejected.cause).toBe(rejected.errors[1])
  })
})

describe('走查手上那一个 App 的关（createAppCloser）', () => {
  test('关在路上时再调：拿到同一个 promise，等那一次关完才落定；关之前拍下进程树', async () => {
    let finishClose
    const stop = vi.fn(() => new Promise((resolve) => { finishClose = resolve }))
    const closer = support.createAppCloser({ stop, treeOf: (pid) => [pid, pid + 1] })
    const first = closer.close({ process: () => ({ pid: 41 }) })
    const second = closer.close(undefined)
    expect(second).toBe(first)
    let settled = false
    void second.then(() => { settled = true })
    await Promise.resolve()
    expect(settled).toBe(false)
    finishClose()
    await second
    expect(settled).toBe(true)
    expect(stop).toHaveBeenCalledOnce()
    expect(closer.trees).toEqual([[41, 42]])
  })

  test('那一次关失败：后来调的也拿到这个失败，不当成关好了', async () => {
    const failure = new Error('Electron close rejected')
    const closer = support.createAppCloser({ stop: async () => { throw failure }, treeOf: (pid) => [pid] })
    const first = closer.close({ process: () => ({ pid: 7 }) })
    first.catch(() => {})
    await expect(closer.close(undefined)).rejects.toBe(failure)
  })

  test('没有在关的 App：立即落定，什么都不关', async () => {
    const stop = vi.fn()
    const closer = support.createAppCloser({ stop, treeOf: (pid) => [pid] })
    await expect(closer.close(undefined)).resolves.toBeUndefined()
    expect(stop).not.toHaveBeenCalled()
    expect(closer.trees).toEqual([])
  })
})

describe('persisted Agent workbench document readback', () => {
  test('selects the active document from the current multi-document schema', () => {
    const active = { id: 'doc-active', title: 'active' }
    expect(support.readPersistedWorkbenchDocument({
      payload: {
        workbenchDocuments: [{ id: 'doc-other', title: 'other' }, active],
        activeDocumentId: active.id,
      },
    })).toEqual({ schema: 'multi', document: active })
  })

  test('keeps legacy single-document reads explicitly classified for compatibility', () => {
    const legacy = { id: 'legacy-doc', title: 'legacy' }
    expect(support.readPersistedWorkbenchDocument({ payload: { workbenchDocument: legacy } })).toEqual({
      schema: 'legacy',
      document: legacy,
    })
  })

  test('fails closed when no supported persisted document schema is present', () => {
    expect(support.readPersistedWorkbenchDocument({ payload: {} })).toEqual({ schema: 'missing', document: null })
  })

  test('does not silently promote legacy readback into current-writer evidence', () => {
    expect(() => support.requireCurrentPersistedWorkbenchDocument({ payload: { workbenchDocument: { id: 'legacy' } } }))
      .toThrow(/legacy workbenchDocument/)
  })
})
