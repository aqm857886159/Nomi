import { makeTempDir } from './_test-temp.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { load } from 'js-yaml'

import { loadConceptRegistry } from './concept-registry-lib.mjs'
import { selectJourneys } from './real-user-test-gates.mjs'
import { REAL_USER_TEST_MANIFEST } from '../tests/system/real-user-test-gates.mjs'
import { trackedFiles } from './lib/gitPaths.mjs'
import { spendReachOf, writeGithubOutput } from './select-quality-gate-profile.mjs'
import { inferRoutes, requiredEvidence } from './pr-judgement-lib.mjs'
import { filesReaching } from './pre-push-gate-inputs.mjs'
import { LARGE_CHANGE_FILES, SPEND_BLOCKING_WALKS, SPEND_WALK_FILES, classifyValidationPolicy, CORE_SMOKE_ADVISORY_CHECK_NAMES, CORE_SMOKE_ADVISORY_FIXTURES, CORE_SMOKE_BLOCKING_CHECK_NAMES, CORE_SMOKE_BLOCKING_FIXTURES, CORE_SMOKE_FIXTURES, packagingManifest, shouldRunSiteDeployRebuild } from './validation-policy.mjs'

function surfaces(result) {
  return {
    coreSmoke: result.coreSmoke,
    unit: result.unit,
    desktop: result.desktop,
    journeys: result.journeys,
    canvas: result.canvas,
    performance: result.performance,
    package: result.package,
    release: result.release,
    failClosed: result.failClosed,
  }
}

const focusedOnly = {
  coreSmoke: true,
  unit: 'focused',
  desktop: false,
  journeys: false,
  canvas: 'none',
  performance: false,
  package: false,
  release: false,
  failClosed: false,
}

const docsOnly = { ...focusedOnly, coreSmoke: false }

test('documentation and isolated renderer changes pay only focused-unit cost', () => {
  assert.deepEqual(surfaces(classifyValidationPolicy(['README.md'])), docsOnly)
  assert.deepEqual(surfaces(classifyValidationPolicy(['src/workbench/timeline/TimelinePanel.tsx'])), focusedOnly)
})

test('docs and approved boards retain docs_only, reviewed static checks have a separate PR exemption', () => {
  for (const [reason, files] of [
    ['docs_only', ['docs/plan/change.md', 'docs/design/boards/sample/Main.board.json']],
    ['static_checks_only', ['scripts/check-file-sizes.mjs']],
    ['static_checks_only', [{ status: 'A', path: 'scripts/check-i18n-key-refs.ts' }]],
    ['static_checks_only', ['scripts/check-rule-aliases.node-test.mjs']],
  ]) {
    const policy = classifyValidationPolicy(files)
    assert.equal(policy.reason, reason)
    assert.deepEqual(surfaces(policy), docsOnly)
    assert.equal(policy.spendWalks, false)
    assert.equal(policy.disclosureWalks, false)
  }
})

test('a static check never masks a risk, unknown script, structural change or main receipt', () => {
  const check = 'scripts/check-file-sizes.mjs'
  for (const file of [
    'src/App.tsx', 'electron/main.ts', 'package.json', 'tests/ux/_launchApp.mjs', 'new-root/feature.js',
    'scripts/check-unknown.mjs', 'scripts/other/check-file-sizes.mjs', 'scripts/validation-policy.mjs',
    'scripts/select-quality-gate-profile.mjs', 'scripts/check-quality-gate-workflow.node-test.mjs',
    'scripts/check-test-waits.mjs', 'scripts/check-board-parity.mjs', 'scripts/check-error-registries.mjs',
    'scripts/electron-install-identity.mjs', 'scripts/release-contract.mjs', 'scripts/gen-model-facts.mjs',
    'scripts/real-user-test-gates.mjs', 'scripts/check-walkthroughs.node-test.mjs', 'scripts/check-design-lab.mjs',
    'scripts/canvas-performance-verdict.mjs', 'scripts/canvas-performance-other.mjs', 'scripts/build-electron.mjs',
    'scripts/check-packaged-deps.mjs', 'scripts/package-build-stamp.mjs', 'scripts/check-site-orphan-lines.mjs',
    'scripts/check-hook-behavior.mjs', 'scripts/check-electron-install.mjs',
  ]) {
    const expected = classifyValidationPolicy([file])
    assert.equal(expected.coreSmoke, true, file)
    for (const files of [[check, file], [file, check]]) {
      assert.deepEqual(classifyValidationPolicy(files), { ...expected, files: files.map(path => ({ status: 'M', path })) }, file)
    }
  }
  for (const eventName of ['push', 'merge_group', 'workflow_dispatch']) {
    assert.equal(classifyValidationPolicy([check], { eventName }).coreSmoke, true)
  }
  assert.equal(classifyValidationPolicy([check], { requestedMode: 'full' }).failClosed, true)
  for (const entry of [{ status: 'D', path: check }, { status: 'R100', path: check, oldPath: 'scripts/check-old.mjs' }]) {
    const policy = classifyValidationPolicy([entry])
    assert.deepEqual([policy.coreSmoke, policy.unit], [true, 'full'], entry.status)
  }
})

// 根目录的 Agent 说明文档（AGENTS.md / CLAUDE.md）算纯文档（2026-09-22 用户拍板）：
// 此前只认 docs/|marketing/|README*，于是 #843 那种只改一份 Agent 说明的 PR 被判
// isolated_change，两格核心冒烟在纯文档 diff 上白跑一遍。
test('根目录的 AGENTS.md / CLAUDE.md 算 docs_only，但只有整份 diff 都是文档才算', () => {
  // (a) 只改一份根目录 Agent 说明 → docs_only，核心冒烟不开。
  for (const path of ['CLAUDE.md', 'AGENTS.md']) {
    const result = classifyValidationPolicy([path])
    assert.deepEqual(surfaces(result), docsOnly, `${path} 应判 docs_only`)
    assert.equal(result.reason, 'docs_only')
    assert.equal(result.coreSmoke, false)
  }
  // 两份一起改，外加真文档目录，仍是 docs_only。
  const mixedDocs = classifyValidationPolicy([
    { status: 'M', path: 'CLAUDE.md' },
    { status: 'M', path: 'AGENTS.md' },
    { status: 'A', path: 'docs/lessons/x.md' },
  ])
  assert.equal(mixedDocs.reason, 'docs_only')
  assert.equal(mixedDocs.coreSmoke, false)

  // (b) 掺一个产品文件就不再是纯文档：冒烟照开，reason 回到 isolated_change。
  const withSource = classifyValidationPolicy(['CLAUDE.md', 'src/workbench/timeline/TimelinePanel.tsx'])
  assert.equal(withSource.reason, 'isolated_change')
  assert.equal(withSource.coreSmoke, true)

  // (c) 阳性对照：本次放宽**只**认这两个名字，根目录别的文件不许顺势变成纯文档。
  //     package.json 仍是打包风险面；贴着代码住的 src/**/CLAUDE.md 也不在放宽范围内。
  for (const path of ['package.json', 'model-catalog.json', 'index.html', 'CHANGELOG.md',
    'src/workbench/generationCanvas/nodes/director/CLAUDE.md']) {
    const result = classifyValidationPolicy([path])
    assert.notEqual(result.reason, 'docs_only', `${path} 不该因这次放宽变成 docs_only`)
    assert.equal(result.coreSmoke, true, `${path} 仍要开核心冒烟`)
  }
})

test('docs-only deletions, including the historical README QR replacement, stay focused', () => {
  // Documentation portion of fb79d8ac94dddb350fef69ed5627868d2140e726.
  const qrFiles = [
    { status: 'M', path: 'README.md' },
    { status: 'M', path: 'README.zh-CN.md' },
    { status: 'D', path: 'docs/media/nomi-canvas-group-wechat-2026-09-01.jpg' },
    { status: 'A', path: 'docs/media/nomi-canvas-group-wechat-2026-09-08.jpg' },
  ]
  for (const files of [qrFiles, [{ status: 'D', path: 'docs/中文.md' }],
    [{ status: 'D', path: 'marketing/old.png' }], [{ status: 'D', path: 'README.old.md' }]]) {
    const result = classifyValidationPolicy(files)
    assert.deepEqual(surfaces(result), docsOnly)
    assert.equal(result.reason, 'docs_only')
  }
  // The historical commit also edited a test: its complete diff must stay full.
  assert.equal(classifyValidationPolicy([...qrFiles,
    { status: 'M', path: 'tests/ux/marketing-home.static.mjs' }]).unit, 'full')
})

test('production deletions and mixed unsafe paths cannot use the docs-only exemption', () => {
  for (const file of ['src/foo.png', 'electron/icon.svg', 'tests/fixtures/qr.png',
    '.github/workflows/check.yml', 'scripts/validation-policy.mjs', 'public/icon.png']) {
    const result = classifyValidationPolicy([
      { status: 'D', path: 'docs/old.md' }, { status: 'D', path: file },
    ])
    assert.equal(result.unit, 'full', file)
    assert.equal(result.coreSmoke, true, file)
    assert.notEqual(result.reason, 'docs_only', file)
    assert.equal(classifyValidationPolicy([{ status: 'D', path: file }], { eventName: 'push' }).failClosed, true, file)
  }
  assert.equal(classifyValidationPolicy([{ status: 'R100', path: 'docs/new.md' }]).failClosed, true)
})

test('Electron changes require full unit and desktop without unrelated canvas, performance, or package work', () => {
  assert.deepEqual(surfaces(classifyValidationPolicy(['electron/tasks/taskAdmission.ts'])), {
    ...focusedOnly,
    unit: 'full',
    desktop: true,
  })
})

test('model execution paths select full unit and real journeys without packaging', () => {
  assert.deepEqual(surfaces(classifyValidationPolicy(['src/config/modelCatalogCache.ts'])), {
    ...focusedOnly,
    unit: 'full',
    journeys: true,
  })
})

test('the resident Agent shell selects the real-user journey lane', () => {
  assert.deepEqual(surfaces(classifyValidationPolicy(['src/workbench/ai/ProjectAgentResidentShell.tsx'])), {
    ...focusedOnly,
    unit: 'full',
    journeys: true,
  })
})

test('the registered product journeys cannot fall back to focused-only validation', () => {
  for (const file of [
    'tests/ux/resident-composer-receipt-fix.e2e.mjs',
    'tests/ux/storyboard-agent-canonical-patch.e2e.mjs',
    'tests/ux/production-mcp-journey.e2e.mjs',
    'tests/ux/golden-path.e2e.mjs',
    'tests/ux/agent-real-user-conversation.walk.mjs',
    'tests/ux/agent-transcript-merge.walk.mjs',
    // 这两条走查守的显示 owner，路径名里没有 `agent`/`model`，得显式点名。
    'src/workbench/ai/resident/residentToolDisplay.ts',
    'src/workbench/ai/resident/timelineAgentSurface.tsx',
    'src/workbench/skillLibrary/skillDisplay.ts',
  ]) {
    assert.deepEqual(surfaces(classifyValidationPolicy([file])), {
      ...focusedOnly,
      unit: 'full',
      journeys: true,
    })
  }
})

test('renderer-to-Electron bridges retain full unit, desktop, and journey coverage', () => {
  assert.deepEqual(surfaces(classifyValidationPolicy(['src/desktop/bridge.ts'])), {
    ...focusedOnly,
    unit: 'full',
    desktop: true,
    journeys: true,
  })
})

test('ordinary canvas behavior and React Flow performance paths select different surfaces', () => {
  assert.deepEqual(
    surfaces(classifyValidationPolicy(['src/workbench/generationCanvas/components/CanvasArrivalHint.tsx'])),
    {
      ...focusedOnly,
      unit: 'full',
      canvas: 'critical',
    },
  )
  assert.deepEqual(
    surfaces(classifyValidationPolicy(['src/workbench/generationCanvas/reactFlow/GenerationCanvasReactFlowViewport.tsx'])),
    {
      ...focusedOnly,
      unit: 'full',
      desktop: true,
      canvas: 'full',
      performance: true,
    },
  )
})

test('lane levels only rise: a later ordinary canvas file never downgrades a full canvas lane', () => {
  // PR #833 real shape: React Flow files first, ordinary generationCanvas files and canvas walks after them.
  const reactFlow = 'src/workbench/generationCanvas/reactFlow/generationCanvasReactFlow.css'
  const ordinary = [
    'src/workbench/generationCanvas/store/generationCanvasStore.ts',
    'tests/ux/canvas-shortcut-parity.walk.mjs',
  ]
  const expected = { ...focusedOnly, unit: 'full', desktop: true, canvas: 'full', performance: true }
  assert.deepEqual(surfaces(classifyValidationPolicy([reactFlow, ...ordinary])), expected)
  assert.deepEqual(surfaces(classifyValidationPolicy([...ordinary, reactFlow])), expected)
  // Same class without the performance lane: a full-canvas walkthrough followed by an ordinary canvas file.
  const fullWalk = 'tests/ux/group-reference-direction.walk.mjs'
  for (const order of [[fullWalk, ordinary[0]], [ordinary[0], fullWalk]]) {
    assert.equal(classifyValidationPolicy(order).canvas, 'full', order.join(' -> '))
  }
})

test('packaging and native runtime identity paths select package without forcing canvas performance', () => {
  assert.deepEqual(surfaces(classifyValidationPolicy(['electron/runtimePaths.ts'])), {
    ...focusedOnly,
    unit: 'full',
    desktop: true,
    package: true,
  })
})

// 2026-12-27：合并请求只有碰到「怎么打包、装什么、装好从哪起」才开那台 Mac，别的等合入后那一遍。
// 09-02 那次漏到主干，是冒烟里手抄了一份动作名单；名单 09-02 起就从源码读，不再靠打包来对。
test('合并请求只有碰到打包的东西才开打包；合入后那一遍照旧', () => {
  const onPullRequest = (entry) => classifyValidationPolicy([entry]).package
  const afterMerge = (entry) => classifyValidationPolicy([entry], { eventName: 'push' }).package
  for (const file of [
    'package.json', 'pnpm-lock.yaml', '.npmrc', 'electron-builder.preview.cjs', 'vite.config.ts', 'build/installer.nsh',
    'patches/ffmpeg-static@5.3.0.patch', 'scripts/packaging/native-binaries.cjs', 'scripts/after-pack-mac.cjs',
    'scripts/ensure-ffmpeg-binary.mjs', 'scripts/electron-build-artifacts.mjs', 'electron/runtimePaths.ts', 'electron/shared/asarUnpackedPath.ts',
    'electron/capabilityCore/mcpNodeLauncher.ts', 'electron/capabilityCore/mcpHttpForwarder.ts',
  ]) assert.equal(onPullRequest(file), true, file)
  // 只改包里装的代码：合并请求不开，合进主干一定开（#2385 碰的就是第一份）。
  for (const file of [
    'electron/capabilityCore/mcpCapabilityProjection.ts', 'electron/capabilityCore/mcpToolCatalog.ts',
    'electron/shared/agentCapabilities/verbs/canvasVerbs.ts', 'electron/main.ts', 'electron/preload.ts', 'tsconfig.json',
  ]) {
    assert.equal(onPullRequest(file), false, file)
    assert.equal(afterMerge(file), true, file)
  }
  // 删一份界面代码不再连带打包。
  assert.equal(onPullRequest({ status: 'D', path: 'src/workbench/foo.ts' }), false)
  assert.equal(afterMerge({ status: 'D', path: 'src/workbench/foo.ts' }), true)
  // package.json 只加了条检查命令：别的照开，打包不开；合入后不看这个记号。
  const scriptsOnly = { status: 'M', path: 'package.json', packagingUnchanged: true }
  assert.equal(onPullRequest(scriptsOnly), false)
  assert.equal(classifyValidationPolicy([scriptsOnly]).unit, 'full')
  assert.equal(afterMerge(scriptsOnly), true)
  assert.equal(classifyValidationPolicy([scriptsOnly, 'pnpm-lock.yaml']).package, true)
  // 认不出的新路径照旧开全套，但不带这台；混着打包的东西照样开。
  const strange = classifyValidationPolicy(['design-sync.config.json'])
  assert.deepEqual([strange.failClosed, strange.unit, strange.package], [true, 'full', false])
  assert.equal(classifyValidationPolicy(['design-sync.config.json', 'pnpm-lock.yaml']).package, true)
  assert.equal(afterMerge('design-sync.config.json'), true)
})

// 30 天里合并请求上这台真红的每一次，当时碰到的打包文件。换表之后每一次都还得开。
test('那台 Mac 真抓到过东西的几次，照样会开', () => {
  for (const files of [
    ['package.json', 'patches/budoux@0.10.5.patch', 'pnpm-lock.yaml', 'vite.config.ts'], // 12-14 界面构建内存撑爆，两轮
    ['package.json', 'pnpm-lock.yaml'], // 12-20 升 Electron 两轮、升 zod 一轮
    ['electron/capabilityCore/mcpConfig.ts', 'electron/capabilityCore/mcpHttpForwarder.ts', 'electron/capabilityCore/mcpInstanceBoot.ts', 'electron/capabilityCore/mcpNodeLauncher.ts'], // 12-23 装好后起不来
  ]) for (const file of files) assert.equal(classifyValidationPolicy([file]).package, true, file)
})

// 打包那一步读到哪些文件，从作业和 package.json 现读：它点名的脚本和配置里写的文件，少一份进表就红。
test('打包作业自己点名的脚本和打包配置里写的文件，合并请求碰到都开打包', () => {
  const at = (file) => path.resolve(import.meta.dirname, '..', file)
  const { scripts, build } = JSON.parse(fs.readFileSync(at('package.json'), 'utf8'))
  const job = load(fs.readFileSync(at('.github/workflows/quality-gate.yml'), 'utf8')).jobs['mac-package']
  // 这几份 Linux 上一样跑：钩子安装、排队锁、样式生成、作业顺带跑的那份单测。
  const sameOnLinux = new Set(['scripts/install-git-hooks.cjs', 'scripts/install-claude-hooks.cjs', 'scripts/with-gates-lock.py', 'scripts/build-tailwind.mjs', 'scripts/electron-install-identity.node-test.mjs'])
  const named = new Set()
  const read = (command) => {
    for (const [file] of command.matchAll(/(?:scripts|tests)\/[\w./-]+\.(?:mjs|cjs|py)/g)) named.add(file)
    for (const [, name] of command.matchAll(/pnpm run ([\w:-]+)/g)) read(scripts[name])
  }
  for (const command of [...job.steps.map((step) => step.run ?? ''), scripts.postinstall, scripts['build:renderer'], scripts['build:electron']]) read(command)
  const readConfig = (value) => {
    if (typeof value === 'string' && fs.statSync(at(value), { throwIfNoEntry: false })?.isFile()) named.add(value)
    else if (value && typeof value === 'object') Object.values(value).forEach(readConfig)
  }
  readConfig(build)
  assert.ok(named.has('scripts/after-pack-mac.cjs') && named.has('build/installer.nsh') && named.has('tests/ux/packaged-mcp-smoke.e2e.mjs'), [...named].join(' '))
  assert.deepEqual([...named].filter((file) => !sameOnLinux.has(file) && !classifyValidationPolicy([file]).package), [])
})

test('package.json 里哪些算打包：除 scripts 全算，scripts 里只算打包这条路上的', () => {
  const at = (change) => packagingManifest(JSON.stringify({
    name: 'nomi', scripts: { 'check:x': 'a', 'dist:mac:dir': 'b' }, dependencies: { zod: '3' }, build: { asar: true }, ...change,
  }))
  assert.equal(at({ scripts: { 'check:y': 'c', 'dist:mac:dir': 'b' } }), at({}))
  for (const change of [
    { scripts: { 'check:x': 'a', 'dist:mac:dir': 'changed' } }, { dependencies: { zod: '4' } }, { build: { asar: false } },
  ]) assert.notEqual(at(change), at({}), JSON.stringify(change))
})

test('the packaged smoke instrument re-runs itself on the PR path', () => {
  assert.deepEqual(surfaces(classifyValidationPolicy(['tests/ux/packaged-mcp-smoke.e2e.mjs'])), {
    ...focusedOnly,
    unit: 'full',
    desktop: true,
    package: true,
  })
})

test('canvas group/reference walkthroughs belong to functional canvas without forcing performance', () => {
  assert.deepEqual(surfaces(classifyValidationPolicy(['tests/ux/group-reference-direction.walk.mjs'])), {
    ...focusedOnly,
    unit: 'full',
    canvas: 'full',
  })
})

test('core flow smoke is on for every product diff — including the shared CSS / generation-workspace shape that escaped on 09-22', () => {
  // 09-22 回归坏在共享 CSS 开关：画布套件因为「没改到 generationCanvas」被跳过。冒烟不跟路径挂钩。
  for (const file of [
    'src/styles/workbench.css',
    'src/workbench/generation/GenerationWorkspace.tsx',
    'src/workbench/timeline/TimelinePanel.tsx',
    'src/i18n/locales/generationCommon.ts',
    'electron/tasks/taskAdmission.ts',
  ]) {
    for (const eventName of ['pull_request', 'push', 'merge_group']) {
      assert.equal(classifyValidationPolicy([file], { eventName }).coreSmoke, true, `${file} (${eventName})`)
    }
  }
  // 文档混进一个非文档文件 = 不是纯文档。
  assert.equal(classifyValidationPolicy(['docs/a.md', 'src/styles/workbench.css']).coreSmoke, true)
  // 纯文档仍然关掉它。
  assert.equal(classifyValidationPolicy(['docs/a.md', 'README.md']).coreSmoke, false)
  // 冒烟自身的清单 / 夹具 / 跑法算验证基础设施：改它就全跑。
  assert.equal(classifyValidationPolicy(['tests/ux/core-smoke/scenarios.mjs']).failClosed, true)
})

test('阻断档与非阻断档：两档互斥、合起来是全集，且 used 当前不阻断', () => {
  // 2026-09-22 用户拍板：empty 阻断，used 照跑不判。升阻断只改 CORE_SMOKE_BLOCKING_FIXTURES 一处，
  // CI 的 continue-on-error 与合后收据都从它派生（各自的门岗测试钉死派生关系）。
  assert.deepEqual([...CORE_SMOKE_BLOCKING_FIXTURES], ['empty'])
  assert.deepEqual([...CORE_SMOKE_ADVISORY_FIXTURES], ['used'])
  assert.deepEqual([...CORE_SMOKE_BLOCKING_CHECK_NAMES], ['Core Flow Smoke (empty)'])
  assert.deepEqual([...CORE_SMOKE_ADVISORY_CHECK_NAMES], ['Core Flow Smoke (used)'])
  // 没有哪个夹具两边都不在（那就是没人管），也没有哪个两边都在。
  assert.deepEqual([...CORE_SMOKE_BLOCKING_FIXTURES, ...CORE_SMOKE_ADVISORY_FIXTURES].sort(), [...CORE_SMOKE_FIXTURES].sort())
  for (const fixture of CORE_SMOKE_FIXTURES) {
    assert.notEqual(CORE_SMOKE_BLOCKING_FIXTURES.includes(fixture), CORE_SMOKE_ADVISORY_FIXTURES.includes(fixture), fixture)
  }
  // 非阻断不等于不跑：CI matrix 仍然是全集。
  assert.ok(CORE_SMOKE_FIXTURES.includes('used'))
})

test('main pushes reuse changed-file risk instead of becoming full only because they are pushes', () => {
  assert.deepEqual(
    surfaces(classifyValidationPolicy(['README.md'], { eventName: 'push' })),
    docsOnly,
  )
})

test('合并请求上删掉和改名按路径归类，改名看新旧两个路径，单测全跑', () => {
  assert.deepEqual(surfaces(classifyValidationPolicy([{ status: 'D', path: 'src/workbench/foo.ts' }])), { ...focusedOnly, unit: 'full' })
  // 从会花钱的目录挪走，也算碰了它。
  const moved = { status: 'R090', path: 'src/workbench/ui/card.tsx', oldPath: 'src/workbench/generationCanvas/spend/SpendApprovalCard.tsx' }
  assert.equal(classifyValidationPolicy([moved]).spendWalks, true)
  assert.deepEqual(classifyValidationPolicy([moved]).files, [moved])
  assert.equal(classifyValidationPolicy([{ status: 'D', path: 'src/App.test.tsx' }]).unit, 'full')
  assert.equal(classifyValidationPolicy([{ status: 'D', path: 'brand-new-root/a.ts' }]).failClosed, true)
})

test('empty, main deletions, source-less renames, and explicit full requests fail closed across every surface', () => {
  const cases = [
    classifyValidationPolicy([]),
    classifyValidationPolicy([{ status: 'D', path: 'src/workbench/foo.ts' }], { eventName: 'push' }),
    classifyValidationPolicy([{ status: 'R100', path: 'src/workbench/renamed.ts', oldPath: 'src/a.ts' }], { eventName: 'push' }),
    classifyValidationPolicy([{ status: 'R100', path: 'src/workbench/renamed.ts' }]),
    classifyValidationPolicy(['README.md'], { requestedMode: 'full' }),
    classifyValidationPolicy(['README.md'], { eventName: 'workflow_dispatch' }),
  ]
  for (const result of cases) {
    assert.deepEqual(surfaces(result), {
      coreSmoke: true,
      unit: 'full',
      desktop: true,
      journeys: true,
      canvas: 'full',
      performance: true,
      package: true,
      release: result.reason === 'explicit_full_validation' || result.reason === 'workflow_dispatch_release_boundary',
      failClosed: true,
    })
  }
})

test('validation infrastructure changes exercise functional coverage without unrelated performance or packaging gates', () => {
  const pullRequest = [['.github/workflows/quality-gate.yml'], ['scripts/select-quality-gate-profile.mjs'], ['scripts/real-user-test-gates.mjs']]
  const contractsOnly = [[{ status: 'R100', path: 'eslint.config.mjs' }], ['vitest.config.ts'], ['scripts/check-test-waits.mjs'], ['scripts/check-test-waits.node-test.mjs']]
  const expected = {
    coreSmoke: true,
    unit: 'full',
    desktop: true,
    journeys: true,
    canvas: 'full',
    performance: false,
    package: false,
    release: false,
    failClosed: true,
  }
  for (const files of [...pullRequest, ...contractsOnly]) assert.deepEqual(surfaces(classifyValidationPolicy(files, { eventName: 'push' })), expected)
  for (const files of pullRequest) assert.deepEqual(surfaces(classifyValidationPolicy(files)), expected)
  // 合并请求上，静态检查和单测自己判得了的不开走查和画布；脚本和配置单测全跑，只改测试文件的跑相关的。
  for (const files of contractsOnly) {
    const unit = String(files[0].path ?? files[0]).includes('.node-test.') ? 'focused' : 'full'
    assert.deepEqual(surfaces(classifyValidationPolicy(files)), { ...focusedOnly, unit })
  }
})

test('performance-instrument changes re-run the performance lane on themselves so a mis-tuned budget cannot merge unverified', () => {
  for (const files of [
    ['scripts/validation-policy.mjs'],
    ['tests/ux/canvas-performance-benchmark.e2e.mjs'],
    ['scripts/canvas-performance-verdict.mjs'],
  ]) {
    assert.deepEqual(surfaces(classifyValidationPolicy(files)), {
      coreSmoke: true,
      unit: 'full',
      desktop: true,
      journeys: true,
      canvas: 'full',
      performance: true,
      package: false,
      release: false,
      failClosed: true,
    })
  }
})

test('validation infrastructure composes monotonically with real product and package risks', () => {
  assert.deepEqual(
    surfaces(
      classifyValidationPolicy([
        '.github/workflows/quality-gate.yml',
        'src/workbench/generationCanvas/reactFlow/GenerationCanvasReactFlowViewport.tsx',
      ]),
    ),
    {
      coreSmoke: true,
      unit: 'full',
      desktop: true,
      journeys: true,
      canvas: 'full',
      performance: true,
      package: false,
      release: false,
      failClosed: true,
    },
  )
  assert.deepEqual(surfaces(classifyValidationPolicy(['scripts/select-quality-gate-profile.mjs', 'package.json'])), {
    coreSmoke: true,
    unit: 'full',
    desktop: true,
    journeys: true,
    canvas: 'full',
    performance: false,
    package: true,
    release: false,
    failClosed: true,
  })
  // The perf instrument composes with packaging risk and still forces its own lane.
  assert.deepEqual(surfaces(classifyValidationPolicy(['scripts/validation-policy.mjs', 'package.json'])), {
    coreSmoke: true,
    unit: 'full',
    desktop: true,
    journeys: true,
    canvas: 'full',
    performance: true,
    package: true,
    release: false,
    failClosed: true,
  })
})

test('mixed changes merge risks monotonically and preserve normalized Git entries', () => {
  const result = classifyValidationPolicy([
    { status: 'M', path: './src/workbench/generationCanvas/components/CanvasArrivalHint.tsx' },
    { status: 'M', path: 'electron/preload.ts' },
  ])
  assert.deepEqual(surfaces(result), {
    ...focusedOnly,
    unit: 'full',
    desktop: true,
    canvas: 'critical',
  })
  assert.deepEqual(result.files, [
    { status: 'M', path: 'src/workbench/generationCanvas/components/CanvasArrivalHint.tsx' },
    { status: 'M', path: 'electron/preload.ts' },
  ])
})

test('GitHub output exposes every policy dimension with stable snake-case names', (t) => {
  const tempRoot = makeTempDir('nomi-validation-output-')
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }))
  const outputPath = path.join(tempRoot, 'output')
  writeGithubOutput(classifyValidationPolicy(['electron/preload.ts']), outputPath)
  const output = Object.fromEntries(
    fs.readFileSync(outputPath, 'utf8').trim().split('\n').map((line) => line.split('=')),
  )
  assert.deepEqual(output, {
    core_smoke: 'true',
    unit: 'full',
    desktop: 'true',
    journeys: 'false',
    spend_walks: 'false',
    disclosure_walks: 'false',
    canvas: 'none',
    performance: 'false',
    package: 'false',
    popup: 'false',
    orphan: 'false',
    evals: 'false',
    release: 'false',
    fail_closed: 'false',
    reason: 'electron:electron/preload.ts',
    changed_count: '1',
    large: 'false',
  })
  const large = (count) => {
    writeGithubOutput(classifyValidationPolicy(Array.from({ length: count }, (_, i) => `docs/${i}.md`)), outputPath)
    return fs.readFileSync(outputPath, 'utf8').trim().split('\n').at(-1)
  }
  assert.deepEqual([large(LARGE_CHANGE_FILES - 1), large(LARGE_CHANGE_FILES)], ['large=false', 'large=true'])
})

// ---- 只在碰到被看的东西时才开的两道：弹层几何普查 popup / 短末行 orphan ----
const narrowed = (files, options) => {
  const { popup, orphan } = classifyValidationPolicy(files, options)
  return { popup, orphan }
}

test('合并请求：普通产品改动两道都不开，碰到被看的东西才开对应的那一道', () => {
  const off = { popup: false, orphan: false }
  for (const [file, on] of [
    ['src/workbench/timeline/TimelinePanel.tsx', {}],
    ['electron/agentLane/laneHost.mts', {}],
    ['src/i18n/locales/onboardingProviders.ts', {}],
    ['docs/plan/x.md', {}],
    ['src/design/NomiSelect.test.tsx', {}], // 纯测试改不了弹层位置
    ['src/design/overlays.tsx', { popup: true }],
    ['src/workbench/settings/SettingsDialog.tsx', { popup: true }], // 11-29 普查真抓到的那次
    ['pnpm-lock.yaml', { popup: true }], // 12-13 升画布库真抓到的那次
    ['vite.config.ts', { popup: true }],
    ['tests/ux/design-lab/popupGeometryTargets.mjs', { popup: true }],
    ['scripts/e2e-shards.mjs', { popup: true }],
    ['src/workbench/workbench.css', { popup: true, orphan: true }],
    ['src/theme/nomiTheme.ts', { popup: true, orphan: true }],
    ['src/design/unbalancedText.json', { popup: true, orphan: true }],
    ['tests/ux/design-lab/design-lab.orphan-lines.spec.mjs', { orphan: true }],
    ['scripts/lib/orphanLineProbe.mjs', { orphan: true }],
    // 改「哪种改动开哪几台」本身，两道都真跑一次
    ['.github/workflows/quality-gate.yml', { popup: true, orphan: true }],
    ['scripts/validation-policy.mjs', { popup: true, orphan: true }],
  ]) assert.deepEqual(narrowed([file]), { ...off, ...on }, file)
})

test('规矩文字评测的演练：碰到它或它判分用的脚本才跑，合入主干那一遍带着；不跑时名单里真的没有它', () => {
  const evals = (file, eventName) => classifyValidationPolicy([file], { eventName }).evals
  for (const file of ['evals/t-text/arms.mjs', 'evals/t-text/tier2.node-test.mjs', 'scripts/pr-body-criteria.mjs', 'scripts/run-node-test-suites.mjs']) {
    assert.equal(evals(file, 'pull_request'), true, file)
    assert.equal(classifyValidationPolicy([file], { eventName: 'pull_request' }).unit, 'full', file)
  }
  for (const file of ['electron/preload.ts', 'src/workbench/timeline/TimelinePanel.tsx', 'docs/plan/x.md', 'scripts/validation-policy.mjs']) {
    assert.equal(evals(file, 'pull_request'), false, file)
    assert.equal(evals(file, 'push'), true, file)
  }
  // 判分脚本的 import 现读，不手抄：evals 多引用一份仓库脚本而没登记，这里红。
  const repoRoot = path.resolve(import.meta.dirname, '..')
  const dir = path.join(repoRoot, 'evals/t-text')
  const imported = fs.readdirSync(dir).filter((name) => name.endsWith('.mjs')).flatMap((name) =>
    [...fs.readFileSync(path.join(dir, name), 'utf8').matchAll(/^import .* from '\.\.\/\.\.\/(scripts\/[^']+)'/gm)].map((match) => match[1]))
  assert.ok(imported.length >= 3, '一份都没读到：写法变了')
  for (const file of new Set(imported)) if (file !== 'scripts/_test-temp.mjs') assert.equal(evals(file, 'pull_request'), true, file)
  const list = (value) => execFileSync(process.execPath, ['scripts/run-node-test-suites.mjs', '--list'], { cwd: repoRoot, encoding: 'utf8', env: { ...process.env, NOMI_EVAL_REHEARSAL: value } }).trim().split('\n')
  const all = list('true')
  assert.ok(all.some((file) => file.startsWith('evals/t-text/')))
  assert.deepEqual(list('false'), all.filter((file) => !file.startsWith('evals/t-text/')))
})

test('合入主干那一遍不收窄：两道按收窄之前的规矩开，认不出的改动全开', () => {
  for (const eventName of ['push', 'merge_group']) {
    for (const file of ['docs/plan/x.md', 'src/workbench/timeline/TimelinePanel.tsx', 'electron/preload.ts', 'src/workbench/generationCanvas/components/CanvasArrivalHint.tsx', 'scripts/check-file-sizes.mjs']) {
      const result = classifyValidationPolicy([file], { eventName })
      assert.equal(result.popup, result.desktop || result.journeys || result.canvas === 'critical', file)
    }
  }
  // 短末行合入后按整个 src/ 和实验室自己认领。
  for (const [file, orphan] of [['src/a.test.tsx', true], ['src/workbench/timeline/TimelinePanel.tsx', true], ['tests/ux/design-lab/README.md', true], ['scripts/check-design-lab.mjs', true], ['electron/preload.ts', false], ['docs/plan/x.md', false]]) {
    assert.equal(classifyValidationPolicy([file], { eventName: 'push' }).orphan, orphan, file)
  }
  for (const result of [classifyValidationPolicy([]), classifyValidationPolicy([{ status: 'D', path: 'src/a.tsx' }], { eventName: 'push' }), classifyValidationPolicy(['new-root/x.js'])]) {
    assert.deepEqual([result.popup, result.orphan], [true, true])
  }
})

test('只有静态检查读的清单不让合并请求开全套；主干照旧全开，混了产品改动就按产品改动算', () => {
  for (const file of ['eslint-suppressions.json', 'dependency-exceptions.json', '.dependency-cruiser.mjs', 'site-demo.html', 'release-please-config.json', '.release-please-manifest.json', '.github/pull_request_template.md', '.github/dependabot.yml']) {
    assert.deepEqual(surfaces(classifyValidationPolicy([file])), focusedOnly, file)
    assert.equal(classifyValidationPolicy([file], { eventName: 'push' }).failClosed, true, file)
  }
  assert.equal(classifyValidationPolicy(['eslint-suppressions.json', 'electron/preload.ts']).unit, 'full')
  assert.equal(classifyValidationPolicy(['eslint-suppressions.json', 'new-root/x.js']).failClosed, true)
  // 样式配置挪得动每一屏：弹层位置、短末行照开，不拖上打包和画布性能。
  const style = classifyValidationPolicy(['tailwind.config.ts'])
  assert.deepEqual([style.popup, style.orphan, style.package, style.performance, style.failClosed], [true, true, false, false, false])
})

// ---- 画布显示归属：谁决定画布上显示什么，改了它就必须跑 full 画布验收 ----
// 「Canvas Acceptance」= 画布 full 档（canvas-landing / canvas-reconcile / batch-production 都只在 full 里）。
// #934 / #940 / #937 都改了画布显示的主人，却只拿到 critical，S5 回归就这样进了 main。

const canvasEscapes = JSON.parse(fs.readFileSync(new URL('./validation-policy-canvas-escapes.json', import.meta.url), 'utf8'))

for (const { pr, why, files } of canvasEscapes) {
  test(`#${pr} 的真实改动清单（${why}）必须选 full 画布验收`, () => {
    assert.equal(classifyValidationPolicy(files).canvas, 'full')
  })
}

test('画布显示的主人，单独改一个文件也要 full 画布验收（electron 一侧的主人此前连 critical 都没有）', () => {
  const owners = [
    'electron/shared/productionShotPhase.ts',
    'electron/shared/productionShotJobs.ts',
    'electron/shared/decideShotClaim.ts',
    'electron/shared/productionRunStop.ts',
    'electron/shared/canvas/generationNodeStatus.ts',
    'electron/productionRun/canvasLandingHost.ts',
    'electron/productionRun/canvasShotClaim.ts',
    'electron/productionRun/multiShotCanvasLanding.ts',
    'electron/productionRun/productionRunCanvasLandingReducer.ts',
    'electron/productionRun/productionRunLifecycle.ts',
    'electron/productionRun/productionRunReducer.ts',
    'electron/productionRun/productionRunProjections.ts',
    'electron/productionRun/batchScheduleDerivation.ts',
    'src/workbench/capability/multiShotCanvasLanding.ts',
    'src/workbench/production/ProductionCanvasLandingHost.tsx',
    'src/workbench/production/productionCanvasLandingStore.ts',
    'src/workbench/production/productionShotOwnership.ts',
    'src/workbench/generationCanvas/nodes/ProductionShotPlaceholder.tsx',
    'src/workbench/generationCanvas/nodes/NodeGeneratingOverlay.tsx',
    'src/workbench/generationCanvas/spend/AnchorCheckpointCard.tsx',
    'src/workbench/generationCanvas/store/generationCanvasStore.ts',
    'src/workbench/generationCanvas/agent/applyCanvasToolCall.ts',
  ]
  for (const file of owners) {
    assert.equal(classifyValidationPolicy([file]).canvas, 'full', file)
  }
})

test('generationCanvas 的每个子目录都必须明确归档：产出画布显示的 → full，只管手势/样式的 → critical（新目录没表态就红）', () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'workbench', 'generationCanvas')
  const dirs = fs.readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)
  const full = new Set(['reactFlow', 'nodes', 'spend', 'store', 'runner', 'model', 'agent', 'events', 'adapters', 'quickActions', 'regionEdit', 'assets'])
  const criticalOnly = new Set(['components', 'hooks', 'styles', 'textEdit', 'videoDepth', 'fixation', 'plugins'])
  for (const dir of dirs) {
    assert.ok(full.has(dir) || criticalOnly.has(dir), `src/workbench/generationCanvas/${dir} 没有在分类器里表态（full 还是 critical）`)
    const level = classifyValidationPolicy([`src/workbench/generationCanvas/${dir}/x.ts`]).canvas
    assert.equal(level, full.has(dir) ? 'full' : 'critical', dir)
  }
  for (const eventName of ['push', 'merge_group']) {
    const result = classifyValidationPolicy(['src/workbench/generationCanvas/assets/sample-cuts.mp4'], { eventName })
    assert.equal(result.canvas, 'full', eventName)
    assert.equal(result.popup, true, eventName)
  }
})

test('画布显示相关概念在概念登记（docs/engineering/concept-owners/）里的 owner 与写口，改了都必须 full 画布验收（清单对着概念表，不靠人记）', () => {
  const registry = loadConceptRegistry(fileURLToPath(new URL('..', import.meta.url)))
  const displaySubjects = new Set([
    'production.shot-phase',
    'production.shot-generation-ownership',
    'production.shot-jobs',
    'production.run-stop-reason',
    'production.run-lifecycle-settle',
    'production.node-run-record',
  ])
  const concepts = registry.concepts.filter((concept) => displaySubjects.has(concept.subject))
  assert.equal(concepts.length, displaySubjects.size, '概念表里少了画布显示相关的概念——改名了就在这里同步，别让清单悄悄失效')
  for (const concept of concepts) {
    const paths = [concept.owner?.path, ...(concept.write_api ?? []).map((entry) => entry.path)].filter(Boolean)
    for (const file of new Set(paths)) {
      assert.equal(classifyValidationPolicy([file]).canvas, 'full', `${concept.subject} 的 ${file}`)
    }
  }
})

// 2026-10-02（复盘 fixes 行 52、133）：认不出的路径默认跑全量，不再悄悄落进 focused。
test('认不出的路径 fail-closed 到全量；认得出的孤立改动仍是 focused', () => {
  for (const file of ['build/entitlements.mac.plist', 'patches/some-dep.patch', 'resources/ffmpeg.bin', 'wrangler.json', 'brand-new-root/thing.ts']) {
    const policy = classifyValidationPolicy([file], { eventName: file.startsWith('brand') || file.startsWith('resources') ? 'pull_request' : 'push' })
    assert.equal(policy.failClosed, true, file)
    assert.equal(policy.unit, 'full', file)
    assert.match(policy.reason, /^unrecognized_path_fail_closed:/, file)
  }
  // 掺在认得出的文件里也一样：整份 diff 里只要有一个认不出的就升档。
  assert.equal(classifyValidationPolicy(['src/utils/foo.ts', 'resources/x.bin']).failClosed, true)
  // 官网的东西合并请求上不开桌面那几台，官网照样重建。
  assert.equal(classifyValidationPolicy(['marketing-docs/src/styles/nomi.css']).desktop, false)
  assert.equal(shouldRunSiteDeployRebuild(['marketing-docs/src/styles/nomi.css']), true)
  // 认得出的孤立改动不受影响
  const isolated = classifyValidationPolicy(['src/utils/foo.ts'])
  assert.equal(isolated.failClosed, false)
  assert.equal(isolated.reason, 'isolated_change')
  assert.equal(classifyValidationPolicy(['docs/x.md']).reason, 'docs_only')
})


test('telemetry and update PRs require the same blocking walks that Linux runs', () => {
  const walks = ['tests/ux/oloop-slice4-disclosure.walk.mjs', 'tests/ux/update-reminder-host.walk.mjs']
  for (const file of [
    'electron/telemetry/telemetryOutbox.ts', 'electron/settings/telemetryIpc.ts', 'electron/shared/contracts/trajectorySubmission.ts',
    'src/workbench/ai/v4/AgentPanelV4Consent.tsx', 'src/workbench/settings/TelemetrySection.tsx',
    'electron/update/updateReminderStore.ts', 'electron/shared/releaseNotesDigest.ts', 'src/ui/app-shell/WhatsNewDialog.tsx',
    'src/ui/app-shell/ReleaseShowcaseView.tsx', 'electron/shared/releaseShowcase.ts',
  ]) {
    const { categories } = inferRoutes([{ path: file, status: 'M' }])
    const evidence = requiredEvidence(categories.map(({ id }) => id)).find(({ id }) => id === 'disclosure-walks')
    assert.deepEqual(evidence?.walks.filter((walk) => walk.blocking).map((walk) => walk.path), walks, file)
    assert.equal(classifyValidationPolicy([file]).disclosureWalks, true, file)
    assert.equal(classifyValidationPolicy([file]).spendWalks, false, file)
  }
  for (const file of walks) {
    const policy = classifyValidationPolicy([file])
    assert.equal(policy.desktop && policy.disclosureWalks, true, file)
  }
  assert.equal(classifyValidationPolicy(['src/utils/unrelated.ts']).disclosureWalks, false)
  assert.equal(classifyValidationPolicy(['README.md']).disclosureWalks, false)
  assert.equal(classifyValidationPolicy([], { requestedMode: 'full' }).disclosureWalks, true)
})

// quality-gate.yml runs test:real-user-journeys:ci with the loopback manifest when journeys is set.
function selectsTextBrainRehearsal(files) {
  return classifyValidationPolicy(files).journeys && selectJourneys(REAL_USER_TEST_MANIFEST).some(
    ({ command, provider }) => provider.loopback.state === 'loopback' && command.command === 'node'
      && command.args[0] === 'tests/ux/apimart-text-brains-real.rehearsal.walk.mjs',
  )
}

test('#2060 protocol, catalog and request mapping changes select the text-brain rehearsal in PR CI', () => {
  // e44fe04774 vs its first parent, excluding docs, evidence and tests of the change.
  const changes = [
    'electron/catalog/apimartTexts.ts', 'electron/catalog/piOwnerMap.json', 'electron/shared/modelFacts.generated.ts',
    'scripts/gen-model-facts.mjs', 'tests/fixtures/model-request-parity/requests.json',
  ]
  assert.ok(selectsTextBrainRehearsal(changes))
  for (const file of [
    ...changes, 'electron/ai/vendorModelConnection.ts', 'electron/agentLane/laneModelProvider.mts',
    'electron/shared/agentLane/laneModelConfig.ts', 'electron/providerAdapter/validator.ts',
    'tests/ux/apimart-text-brains-real.rehearsal.walk.mjs', 'tests/ux/agent-runtime-fixture.mjs', 'tests/ux/_apimartTextChecks.mjs',
  ]) assert.ok(selectsTextBrainRehearsal([file]), file)
})

test('pure-copy PRs do not select the text-brain rehearsal', () => {
  for (const file of ['src/i18n/locales/zh.json', 'docs/README.md']) {
    assert.equal(selectsTextBrainRehearsal([file]), false, file)
  }
})

test('spend routing is data-owned and source changes select journeys', () => {
  assert.equal(SPEND_WALK_FILES.length, 17)
  assert.equal(SPEND_BLOCKING_WALKS.length, 6)
  assert.deepEqual(SPEND_BLOCKING_WALKS.map((walk) => walk.path), [
    'tests/ux/agent-spend-card.walk.mjs',
    'tests/ux/agent-spend-confirm-executes.walk.mjs',
    'tests/ux/agent-spend-full-auto.walk.mjs',
    'tests/ux/agent-spend-generate-remaining.walk.mjs',
    'tests/ux/agent-spend-stop-midway.walk.mjs',
    'tests/ux/core-smoke-spend-confirm.walk.mjs',
  ])
  for (const file of ['electron/productionRun/productionPendingSpend.ts', 'src/workbench/generationCanvas/spend/SpendApprovalCard.tsx']) {
    assert.equal(classifyValidationPolicy([file]).journeys, true, file)
    assert.equal(classifyValidationPolicy([file]).spendWalks, true, file)
  }
  assert.equal(classifyValidationPolicy(['electron/capabilityCore/pendingSpendReferences.ts']).spendWalks, true)
  assert.equal(classifyValidationPolicy(['scripts/validation-policy.mjs']).spendWalks, false)
  assert.equal(classifyValidationPolicy(['src/utils/unrelated.ts']).journeys, false)
})

test('花钱走查按走得到的代码派：只改点头挂着的那一圈也派，只改文案、只摆样子的不派', () => {
  const cwd = path.resolve(import.meta.dirname, '..')
  const reachOf = (file) => spendReachOf([{ path: file, status: 'M' }], { cwd, base: 'HEAD' })
  const policy = (file) => classifyValidationPolicy([file], { spendReach: reachOf(file) })
  // Nomi#2448 换掉的那一圈：名字里都没有 spend，单看名字一条都派不到，每一份单独改也要派到。
  for (const file of [
    'electron/agentLane/laneToolHooks.mts', 'electron/agentLane/lanePiSession.mts', 'electron/agentLane/laneHostDrive.mts',
    'electron/agentLane/laneHost.mts', 'src/workbench/ai/lane/laneViewModel.ts', 'src/workbench/ai/v4/useAgentPanelV4Data.ts',
  ]) {
    assert.equal(classifyValidationPolicy([file]).spendWalks, false, file)
    assert.deepEqual([policy(file).spendWalks, policy(file).journeys], [true, true], file)
  }
  const copy = [...trackedFiles({ cwd, roots: ['src/i18n'] }), 'electron/desktopStrings.ts']
  assert.ok(copy.length > 10, '一份文案都没读到：目录搬了')
  const reach = reachOf('electron/desktopStrings.ts')
  assert.ok(reach.has('electron/agentLane/laneToolHooks.mts'), '文案那一次没有真去算')
  for (const file of [...copy, 'src/design/tokens.ts']) assert.equal(classifyValidationPolicy([file], { spendReach: reach }).spendWalks, false, file)
  assert.equal(reachOf('src/devlab/designLab.tsx').size, 0)
})

test('把通往花钱那一步的引用拆断、把中间那一层删掉，也算走得到', () => {
  const root = makeTempDir('files-reaching-')
  const write = (file, text) => fs.writeFileSync(path.join(root, file), text)
  write('gate.ts', 'export const gate = 1\n')
  write('host.ts', 'export const host = 1\n')
  write('other.ts', "import './host'\n")
  write('far.ts', "import './near.js'\n")
  write('near.ts', "import type { G } from './gate'\n")
  const files = ['gate.ts', 'host.ts', 'other.ts', 'far.ts', 'near.ts']
  const reaching = (before) => [...filesReaching(['gate.ts'], { files, root, before })].sort()
  assert.deepEqual(reaching(), ['far.ts', 'gate.ts', 'near.ts'])
  // 改之前 host → hook → gate；这次 hook 删了、host 不再引用它。
  const before = new Map([['host.ts', "import { hook } from './hook'\n"], ['hook.ts', "export { gate } from './gate'\n"]])
  assert.deepEqual(reaching(before), ['far.ts', 'gate.ts', 'hook.ts', 'host.ts', 'near.ts', 'other.ts'])
})

test('pure test files and colocated non-runtime markdown stay on focused unit without triggering heavy lanes', () => {
  for (const file of [
    'electron/tasks/taskAdmission.test.ts',
    'electron/capabilityCore/mcpSurfaceCollapse.test.ts',
    'electron/shared/agentCapabilities/verbs/canvasVerbs.test.ts',
    'electron/productionRun/productionPendingSpend.test.ts',
    'src/workbench/generationCanvas/reactFlow/viewport.spec.tsx',
    'src/workbench/generationCanvas/store/__tests__/helper.ts',
    'src/workbench/timeline/TimelinePanel.node-test.mjs',
    'src/workbench/generationCanvas/nodes/director/CLAUDE.md',
    'electron/capabilityCore/NOTES.md',
  ]) {
    const policy = classifyValidationPolicy([file])
    assert.deepEqual(surfaces(policy), focusedOnly, file)
    assert.equal(policy.spendWalks, false, file)
    assert.equal(policy.disclosureWalks, false, file)
  }
  // Instrument/harness overrides, agent-runtime suites, and shipped runtime skill/prompt markdown stay protected.
  assert.equal(classifyValidationPolicy(['tests/ux/packaged-mcp-smoke.test.mjs']).package, true)
  assert.equal(classifyValidationPolicy(['tests/ux/canvas-performance-benchmark.test.mjs']).performance, true)
  assert.equal(classifyValidationPolicy(['skills/model-integration/SKILL.md']).journeys, true)
  assert.deepEqual(surfaces(classifyValidationPolicy(['tests/agent-runtime/foo.test.mts'])), {
    ...focusedOnly,
    unit: 'full',
    journeys: true,
  })
  // Non-PR events (push: main, merge_group) keep full safety for test/doc edits.
  for (const eventName of ['push', 'merge_group']) {
    const policy = classifyValidationPolicy(['electron/tasks/taskAdmission.test.ts'], { eventName })
    assert.equal(policy.unit, 'full', eventName)
    assert.equal(policy.desktop, true, eventName)
  }
})

test('renames retain the risk of both paths, including validation infrastructure', () => {
  const rename = { status: 'R100', oldPath: 'scripts/validation-policy.mjs', newPath: 'docs/notes.md' }
  const policy = classifyValidationPolicy([rename])
  assert.equal(policy.unit, 'full')
  assert.equal(policy.desktop, true)
  assert.equal(shouldRunSiteDeployRebuild([rename]), true)
  assert.equal(shouldRunSiteDeployRebuild([{ status: 'R100', oldPath: 'marketing/old.html', path: 'docs/page.md' }]), true)
  assert.equal(shouldRunSiteDeployRebuild([{ status: 'R100', oldPath: 'docs/page.md', newPath: 'docs/new.md' }]), false)
})

test('site demo entry, config, sources and Tailwind build trigger deployment', () => {
  for (const file of ['site-demo.html', 'vite.siteDemo.config.ts', 'src/siteDemo/nested/view.tsx', 'scripts/build-tailwind.mjs']) {
    assert.equal(shouldRunSiteDeployRebuild([file]), true, file)
    assert.equal(shouldRunSiteDeployRebuild([{ status: 'R100', oldPath: file, path: 'docs/demo.md' }]), true, file)
  }
})
