import { describe, expect, it } from 'vitest'
import {
  proposalForTool,
  readableToolDetailRows,
  isReadOnlyToolName,
  readableToolName,
  readableToolPreview,
  readableToolSummary,
  REGISTERED_VERB_DISPLAY_NAMES,
} from './residentToolDisplay'
import { enAgentResident, zhAgentResident } from '../../../i18n/locales/agentResident'
import { partitionResidentProposalFields } from './residentProposalDisplay'
import { CAPABILITY_ALIAS_ENTRIES, CAPABILITY_CONTRACTS } from '../../../../electron/shared/agentCapabilities/registry'
import { modelFacingToolSpecs, resolveModelToolCapabilityId } from '../../../../electron/shared/agentCapabilities/modelFacingToolRegistry'
import { isTimelineTool } from '../../../../electron/shared/timeline/timelineTools'

const translate = (key: string, options?: Record<string, unknown>): string => {
  if (!options) return key
  return `${key}(${Object.entries(options).map(([name, value]) => `${name}=${String(value)}`).join(',')})`
}

describe('resident tool display projection', () => {
  it('names every current lane tool and preserves operation-specific effects', () => {
    expect(modelFacingToolSpecs('internal').filter(spec => readableToolName(translate, spec.name) === 'agentResident.toolGeneric')
      .map(spec => spec.name)).toEqual([])
    expect(readableToolName(translate, 'nomi_canvas_write', { operation: 'create_canvas_nodes' })).toBe('agentResident.toolCanvasCreate')
    expect(readableToolName(translate, 'nomi_storyboard_write', { operation: 'patch_shots' })).toBe('agentResident.toolStoryboardWrite')
    expect(readableToolSummary(translate, 'nomi_canvas_write', { operation: 'create_canvas_nodes' })).toContain('agentResident.toolNoGeneration')
    expect(isReadOnlyToolName('read_full_text')).toBe(true)
    expect(readableToolName(translate, 'nomi_request_tools')).toBe('agentResident.toolPrepareTools')
    expect(readableToolName(translate, 'bash')).toBe('agentResident.toolShell')
    expect(readableToolName(translate, 'powershell')).toBe('agentResident.toolShell')
  })

  it('uses model-supplied summary for shell commands with honest fallback and no command parsing', () => {
    expect(readableToolSummary(translate, 'bash', { command: 'rm -rf build', summary: 'Clean build output' }))
      .toBe('Clean build output')
    expect(readableToolPreview(translate, 'bash', { command: 'rm -rf build', summary: 'Clean build output' }))
      .toBe('Clean build output')
    expect(readableToolSummary(translate, 'powershell', { command: 'Get-ChildItem', summary: '   ' }))
      .toBe('agentResident.toolShellFallbackSummary')
    expect(readableToolPreview(translate, 'bash', { command: 'rm -rf build' }))
      .toBe('agentResident.toolShellFallbackSummary')
  })

  // 2026-10-09 真模型走查：Agent 调的是 write_node_text，面板回执却写「创建或修改镜头卡 · 把镜头卡写入当前画布」。
  // 根因是按契约桶 / 子串说话：几个动词共用 canvas.write，新动词默认继承别人的话。类修法：确切动词名查表 +
  // 遍历整个 lane 目录——每个工具说的话（名字 + 摘要）都必须和别的工具不同，共用桶的新动词不登记就红。
  it('every lane tool says its own thing: no two tools share the same name + summary', () => {
    const seen = new Map<string, string>()
    const clashes: string[] = []
    for (const spec of modelFacingToolSpecs('internal')) {
      const said = `${readableToolName(translate, spec.name)} | ${readableToolSummary(translate, spec.name, {})}`
      // 改时间轴的那几个是一回事：都叫「调整时间线」，改了哪几处由回执那几行说。
      const thing = isTimelineTool(spec.name) ? 'timeline edits' : spec.name
      const other = seen.get(said)
      if (other && other !== thing) clashes.push(`${other} = ${thing}`)
      seen.set(said, thing)
    }
    expect(clashes).toEqual([])
  })

  it('verbs that share one contract bucket are registered (exact table or bucket-native), never riding another verb bucket text', () => {
    const groups = new Map<string, string[]>()
    for (const spec of modelFacingToolSpecs('internal')) {
      const contract = resolveModelToolCapabilityId(spec.name) ?? spec.name
      groups.set(contract, [...(groups.get(contract) ?? []), spec.name])
    }
    const registered = new Set(REGISTERED_VERB_DISPLAY_NAMES)
    const ridingTheBucket = [...groups].filter(([, names]) => names.length > 1)
      .map(([contract, names]) => ({ contract, unregistered: names.filter((name) => !registered.has(name)) }))
      .filter((group) => group.unregistered.length > 0)
    expect(ridingTheBucket).toEqual([])
  })

  it('registered exact verb names are real lane tools, and text-node edits are named as such (zh + en, undoable)', () => {
    const lane = new Set(modelFacingToolSpecs('internal').map((spec) => spec.name))
    expect(REGISTERED_VERB_DISPLAY_NAMES.filter((name) => !lane.has(name))).toEqual([])
    const args = { nodeId: 'gen-v2-text-1', text: 'x' }
    expect(readableToolName(translate, 'write_node_text', args)).toBe('agentResident.toolNodeTextWrite')
    expect(readableToolSummary(translate, 'write_node_text', args)).toBe('agentResident.toolNodeTextWriteSummary')
    expect(readableToolPreview(translate, 'write_node_text', args)).toBe('agentResident.toolNodeTextWriteSummary')
    for (const locale of [zhAgentResident, enAgentResident] as Array<Record<string, string>>) {
      expect(locale.toolNodeTextWrite).toBeTruthy()
      expect(locale.toolNodeTextWrite).not.toMatch(/镜头卡|shot card/i)
      expect(locale.toolNodeTextWriteSummary).toMatch(/可撤销|undone/)
      expect(locale.toolNodeTextWriteSummary).not.toMatch(/镜头卡|shot card/i)
    }
  })

  // 真实测试 ④：撤销一笔画布改动，面板那一行写「调整时间线」——撤销与编辑计划同属 timeline.write，按契约名认就认错了。
  it('names undo as undo, and says which surface it puts back', () => {
    expect(readableToolName(translate, 'undo', { changeId: 'canvas:v1:receipt-1' })).toBe('agentResident.toolUndo')
    expect(readableToolSummary(translate, 'undo', { changeId: 'canvas:v1:receipt-1' })).toBe('agentResident.toolUndoCanvasSummary')
    expect(readableToolPreview(translate, 'undo', { changeId: 'canvas:v1:receipt-1' })).toBe('agentResident.toolUndoCanvasSummary')
    expect(readableToolSummary(translate, 'undo', { changeId: 'timeline:v1:receipt-2' })).toBe('agentResident.toolUndoTimelineSummary')
    expect(readableToolSummary(translate, 'undo', { changeId: 'version:v1:20261227T044012Z-0a1b2c3d4e5f6071' })).toBe('agentResident.toolUndoVersionSummary')
    // 没点名：撤的是哪一面等结果说；还不知道就不说，不猜成时间线。
    expect(readableToolSummary(translate, 'undo', {})).toBe('')
    expect(readableToolPreview(translate, 'undo', {})).toBe('agentResident.toolUndo')
    expect(readableToolSummary(translate, 'undo', { undone: 'canvas' })).toBe('agentResident.toolUndoCanvasSummary')
    expect(readableToolName(translate, 'edit_timeline', { operations: [] })).toBe('agentResident.toolTimelineWrite')
  })

  it('keeps the first layer compact while retaining generation intent', () => {
    const args = { prompt: 'a small cat avatar', modelId: 'provider/image-fast', parameters: { aspectRatio: '1:1', quality: 'standard' } }
    expect(readableToolPreview(translate, 'nomi_start_generation', args)).toBe('agentResident.toolGenerationSummary')
    expect(readableToolSummary(translate, 'nomi_start_generation', args)).toContain('a small cat avatar')
    expect(readableToolSummary(translate, 'nomi_start_generation', args)).toContain('provider/image-fast')
  })

  it('describes read-only calls and storyboard proposals without claiming canvas changes', () => {
    expect(readableToolSummary(translate, 'read_full_text', {})).toBe('agentResident.toolReadNoChange')
    for (const operation of ['propose_storyboard_plan', 'patch_shots']) {
      const args = { operation, shots: [{ index: 1, prompt: 'Opening' }] }
      expect(readableToolName(translate, 'nomi_storyboard_write', args)).toBe('agentResident.toolStoryboardWrite')
      expect(readableToolSummary(translate, 'nomi_storyboard_write', args)).toBe('agentResident.toolStoryboardWriteSummary')
      expect(readableToolPreview(translate, 'nomi_storyboard_write', args)).toBe('agentResident.toolShotCount(count=1)')
      const proposal = proposalForTool(translate, 'nomi_storyboard_write', args)
      expect(proposal?.fields.find(field => field.kind === 'boundary')?.value).toBe('agentResident.toolStoryboardWriteSummary')
      expect(proposal?.fields.find(field => field.kind === 'prompt')?.value).toBe('Opening')
    }
  })

  it('names every registered capability and every surface alias of it, derived from the registry', () => {
    // Class-level, not a spot check. Both lists come from the registry, so a new capability — or a
    // rename of any pi/MCP alias — fails here instead of silently rendering as the generic "工具" in
    // the tool chips and, since the approval card titles itself with this string, on the card a human
    // is asked to approve. Neither list is ever hand-copied.
    const unnamedContracts = CAPABILITY_CONTRACTS
      .map((contract) => contract.id)
      .filter((id) => readableToolName(translate, id) === 'agentResident.toolGeneric')
    expect(unnamedContracts).toEqual([])

    const unnamedAliases = CAPABILITY_ALIAS_ENTRIES
      .filter((entry) => readableToolName(translate, entry.alias) === 'agentResident.toolGeneric')
      .map((entry) => `${entry.surface}:${entry.alias}`)
    expect(unnamedAliases).toEqual([])

    expect(CAPABILITY_CONTRACTS.length).toBeGreaterThan(10)
    expect(CAPABILITY_ALIAS_ENTRIES.length).toBeGreaterThan(CAPABILITY_CONTRACTS.length)
  })

  it('trusts the registry over the words in an alias', () => {
    // `propose_edit_plan` belongs to timeline.read; word-matching sees "edit" and calls it a write.
    expect(isReadOnlyToolName('propose_edit_plan')).toBe(true)
    expect(isReadOnlyToolName('apply_edit_plan')).toBe(false)
    expect(readableToolName(translate, 'insert_at_cursor')).toBe('agentResident.toolDocumentWrite')
    expect(readableToolName(translate, 'read_production_artifact')).toBe('agentResident.toolProductionRead')
  })

  it('reads the operation out of the arguments, not just the collapsed tool name', () => {
    // The canvas surface advertises `nomi_canvas_maintenance` / `nomi_canvas_edit`; the semantics are
    // in `args.operation`. Keying on the name alone made an irreversible delete render as the generic
    // "inspect details" label, so the approval card said nothing about what was being deleted.
    const del = { operation: 'delete_canvas_nodes', nodeIds: ['node-a', 'node-b'] }
    expect(readableToolName(translate, 'nomi_canvas_maintenance', del)).toBe('agentResident.toolCanvasDelete')
    expect(readableToolSummary(translate, 'nomi_canvas_maintenance', del)).toBe('agentResident.toolCanvasDeleteSummary')
    expect(readableToolPreview(translate, 'nomi_canvas_maintenance', del)).toBe('agentResident.toolTargetCount(count=2)')

    const create = { operation: 'create_canvas_nodes', nodes: [{ title: '镜头 1' }] }
    expect(readableToolName(translate, 'nomi_canvas_edit', create)).toBe('agentResident.toolCanvasCreate')
    expect(readableToolPreview(translate, 'nomi_canvas_edit', create)).toContain('agentResident.toolShotCount(count=1)')

    // The pi-side aliases still carry the operation in the name; both halves keep working.
    expect(readableToolName(translate, 'delete_canvas_nodes')).toBe('agentResident.toolCanvasDelete')
  })

  // 同一个工具，交付的东西不同 → 回执必须说不同的话。看工具名不看 payload，Agent 交一张
  // SVG 构图线稿也会被报成「创建或修改镜头卡 · 把镜头卡写入当前画布 · 只建卡不生成」——
  // 三句没一句是真的（它不是镜头卡，也从来不排队生成）。
  it('全是手艺产物的批次，回执按产物语义说，不套镜头卡措辞', () => {
    const deliver = {
      operation: 'create_canvas_nodes',
      nodes: [
        { title: '开场构图线稿', kind: 'agent-artifact', artifact: { fileType: 'svg', content: '<svg/>' } },
        { title: '开场节奏讲解', kind: 'agent-artifact', artifact: { fileType: 'html', content: '<html/>' } },
      ],
    }
    expect(readableToolName(translate, 'nomi_canvas_edit', deliver)).toBe('agentResident.toolCanvasWriteArtifact')
    expect(readableToolPreview(translate, 'nomi_canvas_edit', deliver)).toBe('agentResident.toolArtifactCount(count=2)')
    const summary = readableToolSummary(translate, 'nomi_canvas_edit', deliver)
    expect(summary).toContain('agentResident.toolCanvasWriteArtifactSummary')
    expect(summary).not.toContain('agentResident.toolCanvasWriteSummary')
    // 「不提交生成、不产生费用」对不调模型的手艺产物是废话，不该出现。
    expect(summary).not.toContain('agentResident.toolNoGeneration')
  })

  it('混着镜头卡的批次仍按镜头卡说（那批里确实有镜头卡）', () => {
    const mixed = {
      operation: 'create_canvas_nodes',
      nodes: [{ title: '镜头 1', kind: 'shot' }, { title: '线稿', kind: 'agent-artifact' }],
    }
    expect(readableToolName(translate, 'nomi_canvas_edit', mixed)).toBe('agentResident.toolCanvasCreate')
    expect(readableToolPreview(translate, 'nomi_canvas_edit', mixed)).toContain('agentResident.toolShotCount(count=2)')
  })

  it('partitions proposal content into a compact bar and on-demand evidence', () => {
    const proposal = proposalForTool(translate, 'nomi_start_generation', {
      prompt: 'a small cat avatar',
      modelId: 'provider/image-fast',
      parameters: { aspectRatio: '1:1', quality: 'standard' },
    })
    expect(proposal).toBeDefined()
    const groups = partitionResidentProposalFields(proposal?.fields ?? [])
    expect(groups.compact.map((field) => field.kind)).toEqual(['model', 'parameters', 'target'])
    expect(groups.prompt.map((field) => field.kind)).toEqual(['prompt'])
    expect(groups.estimate?.kind).toBe('estimate')
    // The disclosure retains the original order and every field, including
    // prompt/estimate/boundary, so editing and audit evidence remain reachable.
    expect(groups.details).toEqual(proposal?.fields)
  })

  it('surfaces patch prompt, model and parameters in the disclosed proposal fields', () => {
    const proposal = proposalForTool(translate, 'nomi_operation_create', {
      patch: {
        prompt: 'replace the third shot with a close-up',
        modelId: 'provider/video-cheap',
        parameters: { duration: 6, aspectRatio: '16:9' },
      },
    })
    expect(proposal?.fields).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: 'agentResident.proposalPrompt', value: 'replace the third shot with a close-up', kind: 'prompt' }),
      expect.objectContaining({ label: 'agentResident.proposalModel', value: 'agentResident.toolVideoModel', kind: 'model' }),
      expect.objectContaining({ label: 'agentResident.proposalParameters', value: expect.stringContaining('agentResident.toolParameterDuration: 6'), kind: 'parameters' }),
    ]))
    const detailRows = readableToolDetailRows(translate, 'nomi_operation_create', {
      patch: { prompt: 'replace the third shot', modelId: 'provider/video-cheap', parameters: { duration: 6 } },
    })
    // ResidentApprovalDetail 每行都带 kind 判别符（同上 proposal.fields 断言、partitionResidentProposalFields
    // 都依赖它）——故用 objectContaining 匹配语义字段，不锁死其余行（target/estimate 等）与 kind 之外的形状。
    expect(detailRows).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: 'agentResident.toolPromptLabel', value: 'replace the third shot', kind: 'prompt' }),
      expect.objectContaining({ label: 'agentResident.toolModelLabel', value: 'provider/video-cheap', kind: 'model' }),
      expect.objectContaining({ label: 'agentResident.toolParametersLabel', value: 'agentResident.toolParameterDuration: 6', kind: 'parameters' }),
    ]))
  })

  it('keeps secret arguments out of visible summaries and technical details', () => {
    const args = { prompt: 'cat avatar', modelId: 'provider/image-fast', apiKey: 'sk-secret-value' }
    expect(readableToolSummary(translate, 'nomi_start_generation', args)).toContain('cat avatar')
    expect(readableToolSummary(translate, 'nomi_start_generation', args)).not.toContain('sk-secret-value')
  })

  it('never renders toolParameterHidden noise for known timeline, undo, and skill parameter keys', () => {
    const timelineDetailRows = readableToolDetailRows(translate, 'apply_edit_plan', {
      planId: 'plan-1',
      baseRevision: 'rev-1',
      summary: 'Move clip A',
      operations: [{ kind: 'move', clipId: 'clip-1', startFrame: 24 }],
      durationSec: 4,
    })
    const undoRows = readableToolDetailRows(translate, 'undo', {
      changeId: 'timeline:v1:receipt-1',
      expectedRevision: 'rev-2',
    })
    const skillRows = readableToolDetailRows(translate, 'create_skill', {
      dirName: 'my-skill',
      skillMarkdown: '---\nname: test\n---\n',
    })
    for (const rows of [timelineDetailRows, undoRows, skillRows]) {
      const joined = rows.map(row => `${row.label}:${row.value}`).join('\n')
      expect(joined).not.toContain('toolParameterHidden')
    }
    expect(timelineDetailRows.map(r => r.value).join('\n')).toContain('agentResident.toolParameterDuration: 4')
  })

})
