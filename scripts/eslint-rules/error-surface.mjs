import fs from 'node:fs'

const DIAGNOSTIC_OWNERS = new Set([
  'src/workbench/ai/lane/laneCommandFailure.ts',
  'electron/shared/agentLane/laneDesktopContracts.ts',
  'electron/agentLane/laneIpc.ts',
])
const DISPLAY_SINKS = new Set([
  'setError', 'toast', 'showInfoToast', 'showUndoToast', 'alertDialog', 'confirmDialog', 'report', 'reportFeedback',
])
const CONSOLE_METHODS = new Set(['error', 'warn', 'log', 'debug', 'info'])
const RENDERER_LOGS = new Set(['logRendererError', 'logRendererWarn'])
const LANE_TYPES = /LaneCommandResult|LaneDesktopResult|LaneCommandFailure|laneClient/

const VIEW_MODEL = 'src/workbench/ai/lane/laneViewModel.ts'
// 这些命令路径的错误会经 IPC 成为一次命令失败。工具作者写给模型看的失败正文不在这里管。
const PROSE_FILES = new Set([
  'electron/agentLane/laneIpc.ts',
  'electron/agentLane/laneCommandCodec.ts',
  'electron/agentLane/laneDesktopRuntime.ts',
  'electron/agentLane/laneDesktopInput.ts',
  'electron/agentLane/laneReceiptCommands.ts',
  'electron/agentLane/laneWorkspace.mts',
  'electron/agentLane/laneHost.mts',
  'electron/agentLane/laneSession.mts',
])
export const errorSurfaceAnchors = [VIEW_MODEL, ...PROSE_FILES]

// 删除旧散句时，从正文清单移除该条并同步 count。每条豁免只消费一个位置。
const baseline = JSON.parse(fs.readFileSync(new URL('../error-surface-baseline.json', import.meta.url), 'utf8'))
const PROSE_COUNTS = new Map()
for (const entry of baseline.entries) PROSE_COUNTS.set(entry, (PROSE_COUNTS.get(entry) ?? 0) + 1)

function staticName(node, computed = false) {
  if (node?.type === 'Identifier' && !computed) return node.name
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value
  if (node?.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked
  return undefined
}

function callName(callee) {
  return callee.type === 'MemberExpression' ? staticName(callee.property, callee.computed) : staticName(callee)
}

function diagnosticExit(node) {
  let child = node
  let constructed = false
  for (let parent = node.parent; parent; child = parent, parent = parent.parent) {
    if (parent.type === 'JSXExpressionContainer' || parent.type === 'JSXSpreadAttribute') return 'display'
    if (parent.type === 'NewExpression' && callName(parent.callee) === 'LaneCommandFailure' && parent.arguments.includes(child)) {
      constructed = true
    }
    if (parent.type !== 'CallExpression' || !parent.arguments.includes(child)) continue
    const name = callName(parent.callee)
    if (DISPLAY_SINKS.has(name)) return 'display'
    if (RENDERER_LOGS.has(name) || (parent.callee.object?.name === 'console' && CONSOLE_METHODS.has(name))) return 'allowed'
  }
  return constructed ? 'allowed' : undefined
}

function isFailedCondition(node) {
  if (node.type === 'Identifier') return node.name === 'isError'
  if (node.type === 'LogicalExpression' && node.operator === '&&') {
    return isFailedCondition(node.left) || isFailedCondition(node.right)
  }
  return node.type === 'BinaryExpression' && node.operator === '==='
    && staticName(node.left) === 'status' && staticName(node.right) === 'failed'
}

function isRawToolText(node) {
  return (node.type === 'MemberExpression' && node.object.name === 'part' && staticName(node.property, node.computed) === 'text')
    || (node.type === 'CallExpression' && callName(node.callee) === 'laneToolTextOf')
}

function englishErrorText(node, sourceCode) {
  if (node.type !== 'TemplateLiteral' && !(node.type === 'Literal' && typeof node.value === 'string')) return undefined
  const text = sourceCode.getText(node).slice(1, -1)
  return /\s/.test(text) && /[A-Za-z]/.test(text) ? text : undefined
}

export function errorSurfaceRules({ relPath, hasDescendant }) {
  return {
    'no-diagnostic-sink': {
      meta: {
        type: 'problem',
        messages: {
          diagnosticLeak: '后端 diagnostic 原文只能交给诊断出口，显示时请按错误码走 i18n 文案。',
        },
      },
      create(context) {
        const owner = DIAGNOSTIC_OWNERS.has(relPath(context))
        const sourceCode = context.sourceCode
        let touchesLane
        return {
          MemberExpression(node) {
            if (staticName(node.property, node.computed) !== 'diagnostic') return
            const exit = diagnosticExit(node)
            if (exit === 'allowed') return
            if (exit === undefined && owner) return
            if (!exit) touchesLane ??= sourceCode.getTokens(sourceCode.ast).some((token) => LANE_TYPES.test(token.value))
            if (exit === 'display' || touchesLane) context.report({ node, messageId: 'diagnosticLeak' })
          },
        }
      },
    },
    'tool-output': {
      meta: {
        type: 'problem',
        messages: {
          toolOutput: '失败输出需要独立按 failure.code 取文案，不能显示工具正文。',
          missingOutput: '工具输出判据的 output 落点已移动，请一并迁移这条规则。',
        },
      },
      create(context) {
        if (relPath(context) !== VIEW_MODEL) return {}
        let hasOutput = false
        return {
          Property(node) {
            if (node.parent.type !== 'ObjectExpression' || staticName(node.key, node.computed) !== 'output') return
            hasOutput = true
            const value = node.value
            if (value.type !== 'ConditionalExpression' || !isFailedCondition(value.test)
              || hasDescendant(value, isRawToolText, context.sourceCode)) {
              context.report({ node, messageId: 'toolOutput' })
            }
          },
          'Program:exit'(node) {
            if (!hasOutput) context.report({ node, messageId: 'missingOutput' })
          },
        }
      },
    },
    'lane-error-prose': {
      meta: {
        type: 'problem',
        messages: {
          errorProse: 'lane 命令路径新增了一句英文散句 Error。改成 LANE_ERROR_CODES 里的码，并给两种语言写文案。',
        },
      },
      create(context) {
        const file = relPath(context)
        if (!PROSE_FILES.has(file)) return {}
        const seen = new Map()
        return {
          NewExpression(node) {
            if (node.callee.type !== 'Identifier' || !/^[A-Za-z]*Error$/.test(node.callee.name) || !node.arguments.length) return
            const argument = node.arguments[0]
            const text = englishErrorText(argument, context.sourceCode)
            if (text === undefined) return
            const entry = file + ' :: ' + text
            const count = (seen.get(entry) ?? 0) + 1
            seen.set(entry, count)
            if (count > (PROSE_COUNTS.get(entry) ?? 0)) context.report({ node: argument, messageId: 'errorProse' })
          },
        }
      },
    },
  }
}
