#!/usr/bin/env node
// 接口级「已有能力清单」生成器的测试。
//
// 最要紧的一条是「没登记就列不出来」的红绿对照：用 laneContextFit 的真实场景——在 electron/agentLane/ 新建一个
// 裁剪上下文的文件——证明清单里能看到 pi 的 context-compaction；把这条登记拿掉，清单里就没有了。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, test } from 'node:test'
import { buildCapabilityIndex, DEFAULT_MAX_BYTES, loadRegistries, neighbourhoodOf } from './build-capability-index.mjs'
import { validateArchitectureAnchors } from './docs-index-lib.mjs'
import { CONCEPT_OWNERS_DIR } from './concept-registry-lib.mjs'
import { gitPaths } from './lib/gitPaths.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const real = loadRegistries(root)

const concept = (subject, owner, symbol = 'run') => ({ subject, name: `概念 ${subject}`, owner: { path: owner, symbol } })
const framework = (id, caps) => ({ id, capabilities: caps.map(([capId, scope, provides]) => ({ id: capId, scope, provides })) })

describe('邻域', () => {
  test('electron 取两段，src 取三段', () => {
    assert.equal(neighbourhoodOf('electron/agentLane/laneX.ts'), 'electron/agentLane')
    assert.equal(neighbourhoodOf('src/workbench/ai/lane/foo.ts'), 'src/workbench/ai')
    assert.equal(neighbourhoodOf('src/App.tsx'), 'src')
  })
})

describe('按目标路径筛选', () => {
  const concepts = [
    concept('a.one', 'electron/agentLane/laneA.ts'),
    concept('b.other', 'electron/catalog/catalogB.ts'),
  ]
  const frameworks = [framework('pi', [['compaction', ['electron/agentLane/'], '自动压缩：摘要旧消息'], ['other', ['src/'], '别处']])]

  test('只列同目录 owner 与 scope 命中的框架能力', () => {
    const { text } = buildCapabilityIndex({ concepts, frameworks, targetRel: 'electron/agentLane/new.ts' })
    assert.match(text, /\[pi\] compaction：自动压缩/)
    assert.match(text, /electron\/agentLane\/laneA\.ts#run/)
    assert.doesNotMatch(text, /catalogB/)
    assert.doesNotMatch(text, /\[pi\] other/)
  })

  test('什么都没命中且没给依赖 → 空串，不塞凑数的内容', () => {
    assert.equal(buildCapabilityIndex({ concepts, frameworks, targetRel: 'scripts/x.mjs' }).text, '')
  })

  test('热点目录与稀疏目录都展示可复用生产依赖（含前端 devDependencies），不再因 total >= 3 藏掉现成库', () => {
    const dependencies = ['ai', '@ai-sdk/openai', 'zod']
    const frontendDependencies = ['@mantine/hooks', 'swr']
    const thin = buildCapabilityIndex({ concepts, frameworks, dependencies, frontendDependencies, targetRel: 'electron/ai/new.ts' })
    assert.match(thin.text, /package\.json 可复用生产依赖（含前端已装库）：ai、@ai-sdk\/openai、zod/)
    assert.match(thin.text, /@mantine\/hooks/)
    assert.ok(thin.dependencies >= 3)
    const many = Array.from({ length: 4 }, (_, i) => concept(`c.${i}`, `electron/agentLane/file${i}.ts`))
    const full = buildCapabilityIndex({ concepts: many, frameworks, dependencies, frontendDependencies, targetRel: 'electron/agentLane/new.ts' })
    assert.match(full.text, /通用能力现成库 \/ 唯一主人/)
    assert.match(full.text, /package\.json 可复用生产依赖/)
  })

  test('支持 --topic 按主题查现成库 + 反查 consumers/doors 直接关联本文件的唯一主人', () => {
    const byTopic = buildCapabilityIndex({ ...real, topic: 'cache' })
    assert.match(byTopic.text, /swr/)
    assert.ok(byTopic.bytes <= DEFAULT_MAX_BYTES)
    const withConsumer = [
      { subject: 'demo.owner', name: '演示唯一主人', owner: { path: 'electron/shared/owner.ts', symbol: 'decide' }, consumers: ['electron/agentLane/laneSkillCatalog.mts'] },
    ]
    const direct = buildCapabilityIndex({ concepts: withConsumer, frameworks: [], dependencies: ['p-limit'], frontendDependencies: ['swr'], targetRel: 'electron/agentLane/laneSkillCatalog.mts' })
    assert.match(direct.text, /直接关联本文件的唯一主人/)
    assert.match(direct.text, /electron\/shared\/owner\.ts#decide/)
    assert.equal(direct.directOwners, 1)
  })

  test('依赖名这一行也守总长上限（先砍它，再砍别的）', () => {
    const dependencies = Array.from({ length: 400 }, (_, i) => `some-package-name-${i}`)
    const result = buildCapabilityIndex({ concepts: [], frameworks: [], dependencies, targetRel: 'electron/ai/new.ts' })
    assert.ok(result.bytes <= DEFAULT_MAX_BYTES, `超了 ${result.bytes}`)
    assert.ok(result.dependencies > 0 && result.dependencies < 400)
  })
})

describe('大小上限', () => {
  test('条目太多时按上限截断并说明还有多少', () => {
    const many = Array.from({ length: 80 }, (_, i) => concept(`c.${i}`, `electron/agentLane/file${i}.ts`, `symbolWithALongName${i}`))
    const result = buildCapabilityIndex({ concepts: many, frameworks: [], targetRel: 'electron/agentLane/new.ts' })
    assert.ok(result.bytes <= DEFAULT_MAX_BYTES, `超了 ${result.bytes}`)
    assert.match(result.text, /另有 \d+ 条没列出/)
  })

  test('真实登记表下，常见新建位置的清单都在上限内', () => {
    for (const target of ['electron/agentLane/laneNew.ts', 'electron/capabilityCore/new.ts', 'src/workbench/ai/lane/new.ts', 'src/workbench/generationCanvas/new.tsx', 'electron/catalog/new.ts', 'electron/ai/new.ts', 'electron/providerAdapter/new.ts']) {
      const { bytes } = buildCapabilityIndex({ ...real, targetRel: target })
      assert.ok(bytes <= DEFAULT_MAX_BYTES, `${target} 清单 ${bytes} 字节超上限`)
    }
  })
})

describe('大目录不再给空清单（大目录最容易长轮子）', () => {
  // 两个分支都要有东西给：登记没覆盖的目录列出 package.json 运行时依赖；登记了主人的目录列出已有 owner。
  // electron/ai 在 2026-10-21 文本任务迁 pi-ai 时登记了 model-call.* 几个概念，从前一支挪到后一支；ai / @ai-sdk/* 依赖
  // 同时删掉，依赖名改用还在的 @earendil-works/pi-ai 核对。
  test('真实登记表下，登记没覆盖的目录（electron/mcp、src/workbench/canvas）至少给出依赖名与前端已装库', () => {
    for (const target of ['electron/mcp/x.ts', 'src/workbench/canvas/x.ts']) {
      const result = buildCapabilityIndex({ ...real, targetRel: target })
      assert.ok(result.text.length > 0, `${target} 清单是空的`)
      assert.match(result.text, /package\.json 可复用生产依赖/)
      if (target.startsWith('electron/')) assert.match(result.text, /@earendil-works\/pi-ai/)
      else assert.match(result.text, /@mantine\/hooks/)
    }
  })

  test('真实登记表下，登记了主人的目录（electron/ai）列出已有 owner', () => {
    const result = buildCapabilityIndex({ ...real, targetRel: 'electron/ai/x.ts' })
    assert.match(result.text, /已有 owner/)
    assert.match(result.text, /electron\/ai\/modelCallFetch\.ts#observeModelFetch/)
  })
})

describe('laneContextFit 场景：登记决定看不看得见', () => {
  const target = 'electron/agentLane/laneContextFit.ts'

  test('登记了 context-compaction → 新建这个文件时清单里有 pi 的压缩', () => {
    const { text } = buildCapabilityIndex({ ...real, targetRel: target })
    assert.match(text, /\[pi\] context-compaction：自动压缩 compaction/)
    assert.match(text, /reserveTokens \/ keepRecentTokens/)
  })

  test('拿掉这条登记 → 清单里没有压缩（补登记之前就是这个红灯）', () => {
    const without = real.frameworks.map((fw) => (fw.id === 'pi'
      ? { ...fw, capabilities: fw.capabilities.filter((cap) => cap.id !== 'context-compaction') }
      : fw))
    const { text } = buildCapabilityIndex({ concepts: real.concepts, frameworks: without, targetRel: target })
    assert.doesNotMatch(text, /\[pi\] context-compaction/)
  })
})

describe('不入库、不另起真相源', () => {
  test('仓库里没有被提交的清单产物', () => {
    const tracked = gitPaths(['ls-files'], { cwd: root })
    // 概念登记一个概念一个文件（文件名 = subject）：登记「已有能力清单」这个概念的那个文件不是清单产物
    const offenders = tracked.filter((file) => /capability-index.*\.(json|md|txt)$/i.test(file) && !file.startsWith(`${CONCEPT_OWNERS_DIR}/`))
    assert.deepEqual(offenders, [])
  })
})

describe('跨层架构与设计系统', () => {
  test('中英文主题和真实前端路径都能找到组件和图标主人', () => {
    for (const topic of ['ui-components', '按钮', '组件']) {
      assert.match(buildCapabilityIndex({ topic }).text, /src\/design\//)
    }
    for (const topic of ['icons', '图标', 'tabler']) {
      assert.match(buildCapabilityIndex({ topic }).text, /@tabler\/icons-react.*src\/vendor\/tablerIcons.*ICON_TIERS.*src\/design\/iconTiers.ts/)
    }
    const { text } = buildCapabilityIndex({ ...real, targetRel: 'src/design/actions.tsx' })
    assert.match(text, /ICON_TIERS/)
    assert.match(text, /组件.*src\/design\//)
  })

  test('路径表中的入口、合同和验证文件均存在，文档锚点指向真实声明', () => {
    const paths = new Set()
    for (const { scope, pointer } of real.architecture) {
      assert.ok(!paths.has(scope), scope)
      paths.add(scope)
      assert.ok(fs.existsSync(path.join(root, scope)), scope)
      for (const file of pointer.split(' ').filter(word => /^[\w-]+\/[\w./-]+$/.test(word))) {
        assert.ok(fs.existsSync(path.join(root, file)), file)
      }
    }
    const { errors, anchorCount } = validateArchitectureAnchors(root)
    assert.deepEqual(errors, [])
    assert.ok(anchorCount >= 50)
  })

  test('从现行地图选最具体的子系统，列出合同和验证入口，锚点与文件都可达', () => {
    for (const [targetRel, subsystem, owner] of [
      ['src/workbench/generationCanvas/nodes/director/DirectorEditor.tsx', '3D 导演台工作区', 'mobileBridgeIpc.ts'],
      ['src/workbench/generationCanvas/new.tsx', '生成画布与项目保存', 'projectsIpc.ts'],
      ['src\\workbench\\preview\\inspector\\PreviewInspector.tsx', '时间轴', 'timelineKernel.ts'],
      ['electron/settings/telemetryIpc.ts', 'O-loop', 'trajectorySubmission.ts'],
      ['infra/feedback-worker/src/worker.mjs', 'O-loop', 'telemetryIpc.ts'],
      ['electron/shared/modelArchetypes/entry.ts', '模型档案', 'generationResolveIpc.ts'],
      ['src/vendor/tablerIcons.ts', '设计系统', 'iconTiers.ts'],
      ['scripts/test-focused.mjs', '测试路由', 'test-routing.json'],
    ]) {
      const result = buildCapabilityIndex({ ...real, targetRel })
      const [line] = result.text.split('\n')
      assert.ok(line.startsWith('跨层架构 → docs/ARCHITECTURE-NOW.md · '))
      assert.ok(line?.includes(subsystem) && line.includes(owner), targetRel + ' → ' + line)
      assert.match(line, /IPC.*合同.*验证.*test\./)
      assert.ok(result.bytes <= DEFAULT_MAX_BYTES)
    }
    const near = buildCapabilityIndex({ ...real, targetRel: 'electron/telemetryFake/x.ts' })
    assert.doesNotMatch(near.text, /O-loop/)
  })

  test('仅五个样本有完整调用链，直接命中的链优先，其余保持表序', () => {
    assert.equal(DEFAULT_MAX_BYTES, 2500)
    const samples = [
      ['electron/agentLane/laneDesktopRuntime.ts', 'Agent 会话', ['createDesktopLaneDependencies', 'registerAgentLaneIpc']],
      ['electron/shared/agentCapabilities/modelFacingToolRegistry.ts', '工具与 MCP', ['MODEL_FACING_TOOL_SPECS', 'createLoopbackMcpHttpSession', 'startMcpStdioServer']],
      ['electron/director/mobileBridgeIpc.ts', '3D 导演台工作区', ['registerDirectorMobileIpc', 'createDirectorEditorPersistence']],
      ['electron/shared/modelArchetypes/entry.ts', '模型档案', ['archetypeAndExplicitModeFor', 'installGuiResolveNarrowIpc']],
      ['src/workbench/timeline/clipAudio.ts', '时间轴与预览', ['clipAudioGainAtFrame', 'WorkbenchShell', 'applyTimelineOperations']],
    ]
    const rows = new Map(real.architecture.map(row => [row.name, row]))
    assert.equal(rows.size, 13)
    for (const [targetRel, name, symbols] of samples) {
      const { text, bytes } = buildCapabilityIndex({ ...real, targetRel })
      const [pointer, heading, ...lines] = text.split('\n')
      assert.ok(pointer.includes(name), pointer)
      assert.equal(heading, '入口 → 注册点')
      const chains = rows.get(name).wiringChains
      assert.equal(chains.length, symbols.length)
      for (const [i, symbol] of symbols.entries()) {
        assert.ok(lines[i].includes('#' + symbol), lines[i])
        assert.ok(chains.includes(lines[i]))
        assert.doesNotMatch(lines[i], /[`<>]/)
      }
      assert.equal(bytes, Buffer.byteLength(text))
      assert.ok(bytes <= DEFAULT_MAX_BYTES)
      rows.delete(name)
    }
    for (const { scope, wiringChains } of rows.values()) {
      assert.deepEqual(wiringChains, [])
      assert.doesNotMatch(buildCapabilityIndex({ ...real, targetRel: scope }).text, /入口 → 注册点/)
    }
  })

  test('小预算只展示整条链或稳定文档指针，不留下空标题或半个符号', () => {
    const targetRel = 'electron/agentLane/laneDesktopRuntime.ts'
    const doc = 'docs/ARCHITECTURE-NOW.md'
    const minimal = '跨层架构 → ' + doc + ' · Agent 会话'
    const chain = 'electron/main.ts#registerIpc → electron/agentLane/laneDesktopRuntime.ts#createDesktopLaneDependencies'
    const one = minimal + '\n入口 → 注册点\n' + chain
    const render = (maxBytes) => {
      const { text } = buildCapabilityIndex({ ...real, targetRel, maxBytes })
      assert.ok(Buffer.byteLength(text) <= maxBytes)
      return text
    }
    assert.equal(render(Buffer.byteLength(doc) - 1), '')
    assert.equal(render(Buffer.byteLength(doc)), doc)
    assert.equal(render(Buffer.byteLength(one) - 1), minimal)
    assert.equal(render(Buffer.byteLength(one)), one)
    const { pointer } = real.architecture.find(row => row.name === 'Agent 会话')
    const full = pointer + '\n入口 → 注册点\n' + chain
    assert.equal(render(Buffer.byteLength(full)), full)
    const director = buildCapabilityIndex({
      ...real, targetRel: 'src/workbench/generationCanvas/nodes/director/DirectorEditor.tsx', maxBytes: 240,
    })
    assert.equal(director.text, '跨层架构 → ' + doc + ' · 3D 导演台工作区')
  })

  test('命令行输出含末尾换行也在字节上限内', () => {
    const output = execFileSync(process.execPath, [
      path.join(root, 'scripts/build-capability-index.mjs'), '--path', 'electron/shared/agentCapabilities/askUser.ts',
    ], { stdio: ['ignore', 'pipe', 'pipe'] })
    assert.match(output.toString(), /入口 → 注册点\n/)
    assert.ok(output.byteLength <= DEFAULT_MAX_BYTES)
  })

  test('长路径与很小的预算也不超限，优先保留跨层入口', () => {
    const targetRel = 'src/workbench/timeline/' + '长'.repeat(1000) + '.ts'
    for (const maxBytes of [0, 40, 1800, DEFAULT_MAX_BYTES]) {
      const { text, bytes } = buildCapabilityIndex({ ...real, targetRel, maxBytes })
      assert.ok(bytes <= maxBytes)
      if (maxBytes >= 1800) assert.match(text, /ARCHITECTURE-NOW.md/)
    }
  })
})
