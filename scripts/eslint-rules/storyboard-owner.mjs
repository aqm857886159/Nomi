import { staticKeyName, unwrapTsExpression } from '../t8-structural-guards.mjs'

// 对现有分镜作局部编辑用 editStoryboardPlan，只有以下入口可以整份交付。
const wholePlanAuthors = new Set([
  'src/workbench/workbenchDocumentSlice.ts',
  'src/workbench/creation/storyboard/agentStoryboardDesign.ts',
  'src/workbench/generationCanvas/agent/applyCanvasToolCall.ts',
])

const rawParamOwners = new Set([
  'src/workbench/generationCanvas/agent/storyboardShotScope.ts',
  'src/workbench/generationCanvas/agent/storyboardPlanEdits.ts',
  'src/workbench/generationCanvas/agent/storyboardPatchShots.ts',
  'src/workbench/creation/storyboard/shotRow/ShotComposerBar.tsx',
  'src/workbench/creation/storyboard/shotRow/shotRowModel.ts',
  'src/workbench/creation/storyboard/shotPresentation.ts',
  'src/workbench/creation/storyboard/exec/storyboardOverrideActions.ts',
  'src/workbench/creation/storyboard/StoryboardShotTable.tsx',
  'src/workbench/ai/resident/residentToolDisplay.ts',
])

const designMapOwners = new Set([
  'src/workbench/workbenchDocumentSlice.ts',
  'src/workbench/workbenchStore.ts',
  'src/workbench/workbenchStoreLifetime.ts',
  'src/workbench/project/workbenchProjectContent.ts',
  'src/workbench/project/projectRepository.ts',
  'src/workbench/project/projectNormalize.ts',
  'src/workbench/project/projectRecordSchema.ts',
])

const designKey = 'storyboardDesignsByDocumentId'
const MUTATING_METHODS = new Set(['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin', 'set', 'delete', 'clear'])

function memberKey(member) {
  return staticKeyName(member.property, member.computed)
}

// 函数的返回值不等于原图表。允许排序 slice() 的结果，不允许改 store 的原数组。
function touchesDesignMap(target) {
  let node = unwrapTsExpression(target)
  while (node?.type === 'MemberExpression') {
    if (memberKey(node) === designKey) return true
    node = unwrapTsExpression(node.object)
  }
  return false
}

export function storyboardOwnerRule(relPath) {
  return {
    meta: {
      type: 'problem',
      messages: {
        legacyPlan: '禁止重新引入已退役的 storyboardPlans / storyboardPlan / storyboardPlanCommitted 字段，使用 storyboardDesignsByDocumentId。',
        rawShotParams: '直接读 shot.params / keyframe.params 会丢掉整片默认，请用 storyboardShotScope.ts 的参数解析函数。',
        designMapWrite: '禁止绕过 store 写 storyboardDesignsByDocumentId，请用 editStoryboardPlan / addStoryboardDesign。',
        wholePlan: '修改已有方案时请用 editStoryboardPlan 修改最新版本，不要用 setStoryboardPlan 覆盖整份。',
      },
    },
    create(context) {
      const file = relPath(context)
      const allowRaw = rawParamOwners.has(file)
      const allowMap = designMapOwners.has(file)
      const allowWhole = wholePlanAuthors.has(file)
      function mutation(node, target) {
        if (!allowMap && touchesDesignMap(target)) context.report({ node, messageId: 'designMapWrite' })
      }
      function field(node) {
        const key = staticKeyName(node.key, node.computed)
        if (key === 'storyboardPlan' || key === 'storyboardPlanCommitted') {
          context.report({ node, messageId: 'legacyPlan' })
        }
        if (!allowMap && key === designKey && node.parent?.type === 'ObjectExpression') {
          context.report({ node, messageId: 'designMapWrite' })
        }
      }
      function name(node) {
        const key = staticKeyName(node)
        if (key === 'storyboardPlans') context.report({ node, messageId: 'legacyPlan' })
        if (!allowWhole && key === 'setStoryboardPlan') context.report({ node, messageId: 'wholePlan' })
      }
      return {
        Identifier: name,
        Literal: name,
        TemplateLiteral: name,
        Property: field,
        TSPropertySignature: field,
        MemberExpression(node) {
          if (allowRaw || node.object.type !== 'Identifier') return
          if ((node.object.name === 'shot' || node.object.name === 'keyframe') && memberKey(node) === 'params') {
            context.report({ node, messageId: 'rawShotParams' })
          }
        },
        AssignmentExpression(node) { mutation(node, node.left) },
        UpdateExpression(node) { mutation(node, node.argument) },
        'UnaryExpression[operator="delete"]'(node) { mutation(node, node.argument) },
        CallExpression(node) {
          if (allowMap) return
          const callee = unwrapTsExpression(node.callee)
          if (callee.type !== 'MemberExpression') return
          const method = memberKey(callee)
          if (method === 'assign' && callee.object.type === 'Identifier' && callee.object.name === 'Object') {
            mutation(node, node.arguments[0])
          } else if (MUTATING_METHODS.has(method)) {
            mutation(node, callee.object)
          }
        },
      }
    },
  }
}
