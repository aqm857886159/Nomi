// 四桶减负收口：将 8 组独立 AST/正则子进程检查折入单次 ESLint 通路（推送前 lint:changed，CI lint:ci）。
// 每条规则挂在独立插件命名空间下，避免被后续 flat-config 块覆盖。
import path from 'node:path'

const TEST_IGNORES = [
  '**/*.{test,spec,e2e}.{ts,tsx,mts,cts,js,jsx,mjs,cjs}',
  '**/*.node-test.{ts,tsx,mts,cts,js,jsx,mjs,cjs}',
  '**/__tests__/**',
  '**/__fixtures__/**',
  '**/testSupport/**',
  '**/*TestUtils.ts',
  '**/*.testkit.ts',
  '**/*.d.ts',
]

function relPath(context) {
  const filename = context.filename ?? context.getFilename?.() ?? ''
  const cwd = context.cwd ?? context.getCwd?.() ?? process.cwd()
  return path.relative(cwd, filename).split(path.sep).join('/')
}

// ── 1. desktop-strings-single-home (from check-desktop-strings-single-home.mjs) ──
const LANG_CODE_RE = /^(en|zh|zh-CN)$/
const LANG_ID_RE = /^(en|isEn|isEnglish)$/
const LANG_EXPR_RE = /(?:locale|language|lang)(?:\?\.)?(?:\(\))?$/i
const EQ_OPS = new Set(['==', '===', '!=', '!=='])

function isLangCodeLiteral(node) {
  return node?.type === 'Literal' && typeof node.value === 'string' && LANG_CODE_RE.test(node.value)
}

function selectsLanguage(node, sourceCode) {
  if (!node) return false
  if (node.type === 'Identifier') return LANG_ID_RE.test(node.name)
  if (node.type !== 'BinaryExpression' || !EQ_OPS.has(node.operator)) return false
  const target = isLangCodeLiteral(node.right) ? node.left : isLangCodeLiteral(node.left) ? node.right : null
  return Boolean(target && LANG_EXPR_RE.test(sourceCode.getText(target)))
}

function isBooleanChoice(node, sourceCode) {
  return node.alternate?.type === 'UnaryExpression'
    && node.alternate.operator === '!'
    && sourceCode.getText(node.alternate.argument) === sourceCode.getText(node.consequent)
}

const desktopStringsSingleHomeRule = {
  meta: {
    type: 'problem',
    messages: {
      inline: '请将主进程双语文案放入 electron/desktopStrings.ts 并调用 desktopT，不要在业务代码里内联语言分支。',
    },
  },
  create(context) {
    const sourceCode = context.sourceCode
    return {
      ConditionalExpression(node) {
        if (
          selectsLanguage(node.test, sourceCode)
          && !isBooleanChoice(node, sourceCode)
          && !(isLangCodeLiteral(node.consequent) && isLangCodeLiteral(node.alternate))
        ) {
          context.report({ node, messageId: 'inline' })
        }
      },
      IfStatement(node) {
        if (selectsLanguage(node.test, sourceCode)) {
          context.report({ node, messageId: 'inline' })
        }
      },
      CallExpression(node) {
        if (node.callee.type === 'Identifier' && node.callee.name === 'L' && node.arguments.length === 3) {
          context.report({ node, messageId: 'inline' })
        }
      },
    }
  },
}

// ── 2. network-entry-single-owner (from check-network-entry.mjs) ──
export const NETWORK_ENTRY_EXPLICIT_BOUNDARIES = Object.freeze([
  'electron/appFetch.ts',
  'electron/agentLane/laneModelProvider.mts',
  'electron/capabilityCore/mcpHttpForwarder.ts',
  'electron/parity/generationParityTestUtils.ts',
])

const CLIENT_METHODS = new Map([
  ['undici', new Set(['fetch', 'request', 'pipeline', 'stream', 'connect', 'dispatch'])],
  ...['http', 'https', 'node:http', 'node:https'].map((mod) => [mod, new Set(['request', 'get'])]),
])

function requiredModuleName(node) {
  if (!node) return undefined
  if (node.type === 'AwaitExpression') return requiredModuleName(node.argument)
  if (node.type === 'ImportExpression' && node.source?.type === 'Literal' && typeof node.source.value === 'string') {
    return node.source.value
  }
  if (
    node.type === 'CallExpression'
    && node.callee.type === 'Identifier'
    && node.callee.name === 'require'
    && node.arguments[0]?.type === 'Literal'
    && typeof node.arguments[0].value === 'string'
  ) {
    return node.arguments[0].value
  }
  return undefined
}

function inTypeNode(node) {
  for (let cur = node.parent; cur; cur = cur.parent) {
    if (cur.type.startsWith('TS') && cur.type !== 'TSAsExpression' && cur.type !== 'TSSatisfiesExpression' && cur.type !== 'TSNonNullExpression' && cur.type !== 'TSTypeAssertion') {
      return true
    }
    if (cur.type.endsWith('Statement') || cur.type.endsWith('Declaration') && !cur.type.startsWith('TS')) {
      return false
    }
  }
  return false
}

const networkEntryRule = {
  meta: {
    type: 'problem',
    messages: {
      rawClient: '主进程原始 Node HTTP 客户端绕过了共用传输层，请统一使用 electron/appFetch.ts 的 appFetch。',
      bareFetch: '主进程禁止直接调用 fetch / globalThis.fetch，请使用 appFetch（或显式注入 fetchImpl）。',
      wsDispatcher: '主进程 new WebSocket 必须传入应用级 dispatcher 选项。',
    },
  },
  create(context) {
    const clients = new Map()
    return {
      ImportDeclaration(node) {
        if (node.importKind === 'type') return
        const mod = node.source?.value
        const methods = CLIENT_METHODS.get(mod)
        if (!methods) return
        for (const spec of node.specifiers) {
          if (spec.importKind === 'type') continue
          if (spec.type === 'ImportDefaultSpecifier' || spec.type === 'ImportNamespaceSpecifier') {
            clients.set(spec.local.name, mod)
          } else if (spec.type === 'ImportSpecifier') {
            const imported = spec.imported.type === 'Identifier' ? spec.imported.name : spec.imported.value
            if (methods.has(imported)) context.report({ node: spec, messageId: 'rawClient' })
          }
        }
      },
      VariableDeclarator(node) {
        const mod = requiredModuleName(node.init)
        const methods = CLIENT_METHODS.get(mod)
        if (!methods) return
        if (node.id.type === 'Identifier') {
          clients.set(node.id.name, mod)
        } else if (node.id.type === 'ObjectPattern') {
          for (const prop of node.id.properties) {
            if (prop.type === 'Property') {
              const name = prop.key.type === 'Identifier' ? prop.key.name : prop.key.value
              if (methods.has(name)) context.report({ node: prop, messageId: 'rawClient' })
            }
          }
        }
      },
      Identifier(node) {
        if (node.name !== 'fetch' || inTypeNode(node)) return
        const p = node.parent
        if (!p) return
        const isPropName = (p.type === 'MemberExpression' && !p.computed && p.property === node)
          || (p.type === 'Property' && !p.computed && p.key === node && !p.shorthand)
          || (p.type === 'MethodDefinition' && !p.computed && p.key === node)
          || (p.type === 'PropertyDefinition' && !p.computed && p.key === node)
          || (p.type === 'ImportSpecifier' && p.imported === node)
          || (p.type === 'ExportSpecifier' && p.exported === node)
          || (p.type === 'LabeledStatement' && p.label === node)
        if (isPropName) return
        // Parameter / local variable declaration named `fetch` (e.g. `{ fetch } = deps`) is an injected fetch, not bare global fetch
        if (
          (p.type === 'VariableDeclarator' && p.id === node)
          || (p.type === 'Property' && p.value === node && p.parent?.type === 'ObjectPattern')
          || p.type === 'FunctionDeclaration'
          || p.type === 'FunctionExpression'
          || p.type === 'ArrowFunctionExpression'
          || (p.type === 'AssignmentPattern' && p.left === node)
          || (p.type === 'RestElement' && p.argument === node)
        ) {
          return
        }
        // Only flag if there is no local binding named `fetch` in scope
        let scope = context.sourceCode.getScope(node)
        while (scope) {
          if (scope.type !== 'global' && scope.set.has('fetch')) return
          scope = scope.upper
        }
        context.report({ node, messageId: 'bareFetch' })
      },
      MemberExpression(node) {
        if (inTypeNode(node)) return
        const propName = !node.computed && node.property.type === 'Identifier'
          ? node.property.name
          : node.computed && node.property.type === 'Literal'
            ? node.property.value
            : null
        if (!propName) return
        if (node.object.type === 'Identifier' && node.object.name === 'globalThis' && propName === 'fetch') {
          context.report({ node, messageId: 'bareFetch' })
          return
        }
        const mod = node.object.type === 'Identifier' ? clients.get(node.object.name) : requiredModuleName(node.object)
        if (CLIENT_METHODS.get(mod)?.has(propName)) {
          context.report({ node, messageId: 'rawClient' })
        }
      },
      NewExpression(node) {
        if (node.callee.type !== 'Identifier' || node.callee.name !== 'WebSocket') return
        const opts = node.arguments[1]
        const hasDispatcher = opts?.type === 'ObjectExpression'
          && opts.properties.some((prop) => prop.type === 'Property' && (
            (prop.key.type === 'Identifier' && prop.key.name === 'dispatcher')
            || (prop.key.type === 'Literal' && prop.key.value === 'dispatcher')
          ))
        if (!hasDispatcher) context.report({ node, messageId: 'wsDispatcher' })
      },
    }
  },
}

// ── 3. main-guard-portable (from check-main-guard.mjs) ──
const CONVERTER_NAMES = new Set(['pathToFileURL', 'fileURLToPath'])
const BARE_CMD_CALLEES = new Set(['execFileSync', 'execFile', 'spawnSync', 'spawn'])
const BARE_CMDS = new Set(['pnpm', 'npm', 'npx', 'tsx'])

function calleeIdentName(callee) {
  if (!callee) return ''
  if (callee.type === 'Identifier') return callee.name
  if (callee.type === 'MemberExpression' && !callee.computed && callee.property.type === 'Identifier') return callee.property.name
  return ''
}

function hasDescendant(node, pred, sourceCode) {
  if (!node || typeof node !== 'object') return false
  if (pred(node)) return true
  const keys = sourceCode.visitorKeys[node.type] ?? []
  for (const key of keys) {
    const val = node[key]
    if (Array.isArray(val)) {
      for (const item of val) if (hasDescendant(item, pred, sourceCode)) return true
    } else if (val && typeof val.type === 'string') {
      if (hasDescendant(val, pred, sourceCode)) return true
    }
  }
  return false
}

const isImportMetaUrl = (n) =>
  n?.type === 'MemberExpression' && !n.computed && n.property?.name === 'url'
  && n.object?.type === 'MetaProperty' && n.object.meta?.name === 'import' && n.object.property?.name === 'meta'

const isProcessArgv = (n) =>
  n?.type === 'MemberExpression' && !n.computed && n.property?.name === 'argv'
  && n.object?.type === 'Identifier' && n.object.name === 'process'

const isScriptPathArg = (n) =>
  n?.type === 'MemberExpression' && n.computed && isProcessArgv(n.object)
  && n.property?.type === 'Literal' && n.property.value === 1

const isConverterCall = (n) => n?.type === 'CallExpression' && CONVERTER_NAMES.has(calleeIdentName(n.callee))

const isFileSchemeTpl = (n) =>
  n?.type === 'TemplateLiteral' && n.expressions.length > 0 && /^file:/i.test(n.quasis[0]?.value?.raw ?? '')

const isFileSchemeLit = (n) =>
  (n?.type === 'Literal' && typeof n.value === 'string' && /^file:/i.test(n.value))
  || (n?.type === 'TemplateLiteral' && /^file:/i.test(n.quasis[0]?.value?.raw ?? ''))

const isNewUrl = (n) =>
  n?.type === 'NewExpression' && (
    (n.callee?.type === 'Identifier' && n.callee.name === 'URL')
    || (n.callee?.type === 'MemberExpression' && !n.computed && n.callee.property?.name === 'URL')
  )

function leftmostPlus(n) {
  let cur = n
  while (cur?.type === 'BinaryExpression' && cur.operator === '+') cur = cur.left
  return cur
}

const mainGuardPortableRule = {
  meta: {
    type: 'problem',
    messages: {
      argvUrl: '判断脚本入口请用 pathToFileURL(process.argv[1]).href，不要手拼 file:// URL（Windows 下恒不等导致门岗静默跳过）。',
      importBarePath: '动态 import 本地路径请先经 pathToFileURL / scripts/lib/repoPaths.mjs 转换，不要传裸 path.join/resolve 或手拼 file:// 模板。',
      bareCmdSpawn: '跨平台禁止无 shell 直接 spawn/execFile pnpm/npm/npx/tsx（Windows 下为 .cmd 会报 ENOENT），请用 process.execPath 或带 shell 选项。',
    },
  },
  create(context) {
    const sourceCode = context.sourceCode
    const isHandBuiltUrl = (node) =>
      isFileSchemeTpl(node)
      || (node.type === 'BinaryExpression' && node.operator === '+' && isFileSchemeLit(leftmostPlus(node)))
      || (isNewUrl(node) && !hasDescendant(node, isConverterCall, sourceCode))
    return {
      TemplateLiteral(node) {
        if (isFileSchemeTpl(node) && hasDescendant(node, isScriptPathArg, sourceCode)) {
          context.report({ node, messageId: 'argvUrl' })
        }
      },
      BinaryExpression(node) {
        if (node.operator === '+' && isFileSchemeLit(leftmostPlus(node)) && hasDescendant(node, isScriptPathArg, sourceCode)) {
          context.report({ node, messageId: 'argvUrl' })
          return
        }
        if (EQ_OPS.has(node.operator)) {
          const sides = [node.left, node.right]
          const metaSide = sides.find((s) => hasDescendant(s, isImportMetaUrl, sourceCode))
          const otherSide = sides.find((s) => s !== metaSide)
          if (metaSide && otherSide) {
            if (hasDescendant(otherSide, (c) => isFileSchemeLit(c) || (isNewUrl(c) && !hasDescendant(c, isConverterCall, sourceCode)), sourceCode)) {
              context.report({ node, messageId: 'argvUrl' })
            } else if (hasDescendant(otherSide, isProcessArgv, sourceCode) && !sides.some((s) => hasDescendant(s, isConverterCall, sourceCode))) {
              context.report({ node, messageId: 'argvUrl' })
            }
          }
        }
      },
      NewExpression(node) {
        if (isHandBuiltUrl(node) && hasDescendant(node, isScriptPathArg, sourceCode)) {
          context.report({ node, messageId: 'argvUrl' })
        }
      },
      ImportExpression(node) {
        const arg = node.source
        if (!arg) return
        const isPathCall = arg.type === 'CallExpression'
          && arg.callee.type === 'MemberExpression'
          && !arg.callee.computed
          && arg.callee.object.type === 'Identifier'
          && arg.callee.object.name === 'path'
          && (arg.callee.property.name === 'join' || arg.callee.property.name === 'resolve')
        const isHandUrl = isFileSchemeTpl(arg) && !hasDescendant(arg, isConverterCall, sourceCode)
        if (isPathCall || isHandUrl) context.report({ node, messageId: 'importBarePath' })
      },
      CallExpression(node) {
        if (
          BARE_CMD_CALLEES.has(calleeIdentName(node.callee))
          && node.arguments.length > 0
          && node.arguments[0].type === 'Literal'
          && typeof node.arguments[0].value === 'string'
          && BARE_CMDS.has(node.arguments[0].value)
          && !node.arguments.slice(1).some((arg) => /\bshell\b/.test(sourceCode.getText(arg)))
        ) {
          context.report({ node, messageId: 'bareCmdSpawn' })
        }
      },
    }
  },
}

// ── 4. storyboard-owner (from check-storyboard-owner.mjs) ──
export const STORYBOARD_RAW_PARAMS_ALLOWED = Object.freeze([
  'src/workbench/generationCanvas/agent/storyboardShotScope.ts',
  'src/workbench/generationCanvas/agent/storyboardPlanEdits.ts',
  'src/workbench/generationCanvas/agent/storyboardPatchShots.ts',
  'src/workbench/generationCanvas/agent/storyboardPlan.ts',
  'src/workbench/creation/storyboard/shotRow/ShotComposerBar.tsx',
  'src/workbench/creation/storyboard/shotRow/shotRowModel.ts',
  'src/workbench/creation/storyboard/shotPresentation.ts',
  'src/workbench/creation/storyboard/exec/storyboardOverrideActions.ts',
  'src/workbench/creation/storyboard/exec/storyboardProjection.ts',
  'src/workbench/creation/storyboard/StoryboardShotTable.tsx',
  'src/workbench/ai/resident/residentToolDisplay.ts',
])

export const STORYBOARD_DESIGN_MAP_ALLOWED = Object.freeze([
  'src/workbench/workbenchDocumentSlice.ts',
  'src/workbench/workbenchStore.ts',
  'src/workbench/workbenchStoreLifetime.ts',
  'src/workbench/project/workbenchProjectContent.ts',
  'src/workbench/project/projectRepository.ts',
  'src/workbench/project/projectNormalize.ts',
  'src/workbench/project/projectRecordSchema.ts',
])

const RAW_PARAMS_ALLOWED_SET = new Set(STORYBOARD_RAW_PARAMS_ALLOWED)
const DESIGN_MAP_ALLOWED_SET = new Set(STORYBOARD_DESIGN_MAP_ALLOWED)

const storyboardOwnerRule = {
  meta: {
    type: 'problem',
    messages: {
      legacyPlan: '禁止重新引入已退役的 storyboardPlans / storyboardPlan / storyboardPlanCommitted 字段（唯一主人为 storyboardDesignsByDocumentId）。',
      rawShotParams: '不要直接读 shot.params / keyframe.params（整片默认会静默丢失），请调用 storyboardShotScope.ts 的 resolveShotParams / resolveKeyframeParams。',
      designMapWrite: '禁止在 store 写入口之外直接写 storyboardDesignsByDocumentId，请调用 setStoryboardPlan / addStoryboardDesign。',
    },
  },
  create(context) {
    const file = relPath(context)
    const allowRawParams = RAW_PARAMS_ALLOWED_SET.has(file)
    const allowDesignMap = DESIGN_MAP_ALLOWED_SET.has(file)
    return {
      Identifier(node) {
        if (node.name === 'storyboardPlans') {
          context.report({ node, messageId: 'legacyPlan' })
        }
      },
      Property(node) {
        const keyName = !node.computed && node.key.type === 'Identifier'
          ? node.key.name
          : node.key.type === 'Literal' ? node.key.value : null
        if (keyName === 'storyboardPlan' || keyName === 'storyboardPlanCommitted') {
          context.report({ node, messageId: 'legacyPlan' })
        }
        if (!allowDesignMap && keyName === 'storyboardDesignsByDocumentId' && node.parent?.type === 'ObjectExpression') {
          context.report({ node, messageId: 'designMapWrite' })
        }
      },
      TSPropertySignature(node) {
        const keyName = !node.computed && node.key.type === 'Identifier' ? node.key.name : null
        if (keyName === 'storyboardPlan' || keyName === 'storyboardPlanCommitted') {
          context.report({ node, messageId: 'legacyPlan' })
        }
      },
      MemberExpression(node) {
        if (
          !allowRawParams
          && !node.computed
          && node.property.type === 'Identifier'
          && node.property.name === 'params'
          && node.object.type === 'Identifier'
          && (node.object.name === 'shot' || node.object.name === 'keyframe')
        ) {
          context.report({ node, messageId: 'rawShotParams' })
        }
      },
      AssignmentExpression(node) {
        if (allowDesignMap) return
        const target = node.left
        if (
          target.type === 'MemberExpression'
          && ((!target.computed && target.property.type === 'Identifier' && target.property.name === 'storyboardDesignsByDocumentId')
            || (target.computed && target.property.type === 'Literal' && target.property.value === 'storyboardDesignsByDocumentId'))
        ) {
          context.report({ node, messageId: 'designMapWrite' })
        }
      },
    }
  },
}

// ── 5. heavy-path-zero-debt (from check-heavy-path.mjs zero-debt rules) ──
const heavyPathZeroDebtRule = {
  meta: {
    type: 'problem',
    messages: {
      nodeSizeBounds: '不要在 nodeSizing.ts 之外重复定义 MIN_NODE_WIDTH / MAX_NODE_WIDTH / MIN_NODE_HEIGHT / MAX_NODE_HEIGHT。',
      nodeStreamResponse: '禁止把 Node 流交给 Readable.toWeb / new Response(createReadStream(...)) 管理生命周期，请用 createOwnedFileStream()。',
      ffmpegLoop: '禁止使用 ffmpeg `-loop` 静帧输入，请改用 electron/export/ffmpegGraphPrimitives.ts 的 placeOnTimeline()。',
      mainSyncChild: '主进程禁止同步等待外部子进程（spawnSync / execFileSync / execSync），请改用异步子进程 + timeout。',
      unguardedFsync: '禁止绕过 electron/durability.ts 的落盘屏障直接调用 fsyncSync（请用 fsyncIfDurable 或先判 isDurable()）。',
    },
  },
  create(context) {
    const file = relPath(context)
    const sourceCode = context.sourceCode
    const inElectron = file.startsWith('electron/')
    const isSyncChildExempt = file === 'electron/productionRun/productionRunE2eFixture.ts'
    const isNodeSizing = file.endsWith('/nodes/nodeSizing.ts')
    const isDurability = file === 'electron/durability.ts'
    return {
      VariableDeclarator(node) {
        if (
          !isNodeSizing
          && node.id.type === 'Identifier'
          && /^(?:MIN|MAX)_NODE_(?:WIDTH|HEIGHT)$/.test(node.id.name)
        ) {
          context.report({ node, messageId: 'nodeSizeBounds' })
        }
      },
      Literal(node) {
        if (node.value === '-loop') context.report({ node, messageId: 'ffmpegLoop' })
      },
      TemplateElement(node) {
        if (node.value.cooked === '-loop' && node.parent?.expressions?.length === 0) {
          context.report({ node, messageId: 'ffmpegLoop' })
        }
      },
      CallExpression(node) {
        const name = calleeIdentName(node.callee)
        if (
          node.callee.type === 'MemberExpression'
          && !node.callee.computed
          && node.callee.object.type === 'Identifier'
          && node.callee.object.name === 'Readable'
          && node.callee.property.name === 'toWeb'
        ) {
          context.report({ node, messageId: 'nodeStreamResponse' })
        }
        if (inElectron && !isSyncChildExempt && (name === 'spawnSync' || name === 'execFileSync' || name === 'execSync')) {
          context.report({ node, messageId: 'mainSyncChild' })
        }
        if (!isDurability && name === 'fsyncSync') {
          // Allow only when enclosing function calls isDurable()
          let cur = node.parent
          while (cur && !/Function/.test(cur.type)) cur = cur.parent
          const scopeText = sourceCode.getText(cur ?? sourceCode.ast)
          if (!/\bisDurable\s*\(\s*\)/.test(scopeText)) {
            context.report({ node, messageId: 'unguardedFsync' })
          }
        }
      },
      NewExpression(node) {
        if (node.callee.type === 'Identifier' && node.callee.name === 'Response' && node.arguments[0]?.type === 'CallExpression') {
          const argName = calleeIdentName(node.arguments[0].callee)
          if (argName === 'createReadStream' || argName === 'from') {
            const text = sourceCode.getText(node.arguments[0].callee)
            if (/(?:^|\.)createReadStream$|^Readable\.from$/.test(text)) {
              context.report({ node, messageId: 'nodeStreamResponse' })
            }
          }
        }
      },
    }
  },
}

// ── 6. ffmpeg-process-single-owner (from check-import-ffmpeg-owner.test.mjs) ──
export const FFMPEG_PROCESS_OWNER = 'electron/export/mediaProbe.ts'
export const DIRECT_FFMPEG_LAUNCH_BASELINE = Object.freeze([
  'electron/localSpeech/localSpeechTranscribe.ts',
  'electron/video/detectShotCuts.ts',
  'electron/video/extractAudioTrack.ts',
  'electron/video/extractVideoFrame.ts',
  'electron/video/framesToVideo.ts',
  'electron/video/trimVideo.ts',
  'electron/productionRun/productionRunE2eFixture.ts',
  'electron/video/depthVideoJob.ts',
])

const CHILD_PROCESS_MODS = new Set(['child_process', 'node:child_process'])
const LAUNCHER_NAMES = new Set(['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork'])
const FFMPEG_WORD_RE = /ff(?:mpeg|probe)/i

const ffmpegProcessOwnerRule = {
  meta: {
    type: 'problem',
    messages: {
      directLaunch: '主进程起 ffmpeg / ffprobe 子进程必须走 electron/export/mediaProbe.ts 的 runBoundedProcess，禁止直接 spawn/execFile。',
    },
  },
  create(context) {
    const sourceCode = context.sourceCode
    const launcherAliases = new Set()
    const cpNamespaces = new Set()
    return {
      ImportDeclaration(node) {
        if (!CHILD_PROCESS_MODS.has(node.source?.value)) return
        for (const spec of node.specifiers) {
          if (spec.type === 'ImportDefaultSpecifier' || spec.type === 'ImportNamespaceSpecifier') {
            cpNamespaces.add(spec.local.name)
          } else if (spec.type === 'ImportSpecifier') {
            const imported = spec.imported.type === 'Identifier' ? spec.imported.name : spec.imported.value
            if (LAUNCHER_NAMES.has(imported)) launcherAliases.add(spec.local.name)
          }
        }
      },
      CallExpression(node) {
        const isDirect = node.callee.type === 'Identifier' && launcherAliases.has(node.callee.name)
        const isNs = node.callee.type === 'MemberExpression'
          && !node.callee.computed
          && node.callee.object.type === 'Identifier'
          && cpNamespaces.has(node.callee.object.name)
          && LAUNCHER_NAMES.has(node.callee.property.name)
        if (!isDirect && !isNs) return
        const firstArg = node.arguments[0]
        if (firstArg && FFMPEG_WORD_RE.test(sourceCode.getText(firstArg))) {
          context.report({ node, messageId: 'directLaunch' })
        }
      },
    }
  },
}

// ── 7. canvas-edge-writers (from check-canvas-edge-writers.mjs) ──
export const CANVAS_EDGE_WRITERS = Object.freeze([
  'src/workbench/generationCanvas/store/canvasEdgeWrite.ts',
  'src/workbench/generationCanvas/store/canvasDocumentCommit.ts',
  'src/workbench/generationCanvas/store/canvasGraphActions.ts',
  'src/workbench/generationCanvas/store/canvasNodeActions.ts',
  'src/workbench/generationCanvas/store/generationCanvasStore.ts',
  'electron/capabilityCore/canvasGraph.ts',
  'electron/shared/canvas/externalCanvasWrite.ts',
  'electron/capabilityCore/dispatcherCanvas.ts',
  'src/workbench/generationCanvas/events/canvasEventReducer.ts',
  'src/workbench/generationCanvas/agent/canvasWriteTarget.ts',
  'src/workbench/generationCanvas/agent/storyboardPlan.ts',
  'src/workbench/generationCanvas/runner/generationRunController.ts',
  'src/workbench/project/projectCategoryMigration.ts',
  'src/workbench/project/storyboardTableRetirement.ts',
  'src/workbench/project/projectV51ToV60Migration.ts',
  'src/workbench/generationCanvas/store/canvasSavedForm.ts',
])

const EDGE_MUTATORS = new Set(['push', 'unshift', 'splice', 'pop', 'shift', 'fill', 'copyWithin', 'reverse', 'sort'])
const EDGE_SETTERS = new Set(['set', 'setState', 'assign'])

function isEdgesMember(node) {
  return node?.type === 'MemberExpression' && (
    (!node.computed && node.property.type === 'Identifier' && node.property.name === 'edges')
    || (node.computed && node.property.type === 'Literal' && node.property.value === 'edges')
  )
}

const canvasEdgeWritersRule = {
  meta: {
    type: 'problem',
    messages: {
      unownedEdgeWrite: '直接写画布 .edges 数组但不在注册写边名单里：新边只能经 appendAdmittedEdges / connectNodes 过闸写入。',
    },
  },
  create(context) {
    return {
      AssignmentExpression(node) {
        if (isEdgesMember(node.left)) context.report({ node, messageId: 'unownedEdgeWrite' })
      },
      CallExpression(node) {
        if (
          node.callee.type === 'MemberExpression'
          && !node.callee.computed
          && EDGE_MUTATORS.has(node.callee.property.name)
          && isEdgesMember(node.callee.object)
        ) {
          context.report({ node, messageId: 'unownedEdgeWrite' })
        }
      },
      ObjectExpression(node) {
        const hasEdgesProp = node.properties.some((prop) => prop.type === 'Property' && (
          (!prop.computed && prop.key.type === 'Identifier' && prop.key.name === 'edges')
          || (prop.key.type === 'Literal' && prop.key.value === 'edges')
        ))
        if (!hasEdgesProp) return
        const hasSpread = node.properties.some((prop) => prop.type === 'SpreadElement')
        const handedToSetter = node.parent?.type === 'CallExpression'
          && node.parent.arguments.includes(node)
          && EDGE_SETTERS.has(calleeIdentName(node.parent.callee))
        if (hasSpread || handedToSetter) context.report({ node, messageId: 'unownedEdgeWrite' })
      },
    }
  },
}

// ── 8. error-surface-diagnostic-sink (from check-error-surface.mjs rule ②) ──
const DISPLAY_SINKS_SET = new Set([
  'setError', 'toast', 'showInfoToast', 'showUndoToast', 'alertDialog', 'confirmDialog', 'report', 'reportFeedback',
])

const errorSurfaceDiagnosticSinkRule = {
  meta: {
    type: 'problem',
    messages: {
      diagnosticLeak: '后端错误 diagnostic 原文不许进入界面显示汇（setError / toast / alertDialog 等），请按错误码走 i18n 文案。',
    },
  },
  create(context) {
    const sourceCode = context.sourceCode
    return {
      CallExpression(node) {
        if (!DISPLAY_SINKS_SET.has(calleeIdentName(node.callee))) return
        for (const arg of node.arguments) {
          if (hasDescendant(arg, (n) => n?.type === 'MemberExpression' && !n.computed && n.property?.name === 'diagnostic', sourceCode)) {
            context.report({ node: arg, messageId: 'diagnosticLeak' })
          }
        }
      },
    }
  },
}

export const w2FoldedGuardBlocks = [
  {
    files: ['electron/**/*.{ts,tsx}'],
    ignores: [...TEST_IGNORES, 'electron/desktopStrings.ts', 'electron/i18n.ts'],
    plugins: { 'w2-desktop-strings': { rules: { 'single-home': desktopStringsSingleHomeRule } } },
    rules: { 'w2-desktop-strings/single-home': 'error' },
  },
  {
    files: ['electron/**/*.{ts,mts,cts}'],
    ignores: [...TEST_IGNORES, ...NETWORK_ENTRY_EXPLICIT_BOUNDARIES],
    plugins: { 'w2-network-entry': { rules: { 'single-owner': networkEntryRule } } },
    rules: { 'w2-network-entry/single-owner': 'error' },
  },
  {
    files: [
      'src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}',
      'electron/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}',
      'scripts/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}',
      'tests/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}',
      'evals/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}',
    ],
    ignores: ['**/*.d.ts', 'scripts/eslint-rules/w2-folded-guards.node-test.mjs'],
    plugins: { 'w2-main-guard': { rules: { portable: mainGuardPortableRule } } },
    rules: { 'w2-main-guard/portable': 'error' },
  },
  {
    files: ['src/workbench/**/*.{ts,tsx}'],
    ignores: TEST_IGNORES,
    plugins: { 'w2-storyboard-owner': { rules: { 'single-owner': storyboardOwnerRule } } },
    rules: { 'w2-storyboard-owner/single-owner': 'error' },
  },
  {
    files: ['src/**/*.{ts,tsx,mts,cts}', 'electron/**/*.{ts,tsx,mts,cts}'],
    ignores: TEST_IGNORES,
    plugins: { 'w2-heavy-path': { rules: { 'zero-debt': heavyPathZeroDebtRule } } },
    rules: { 'w2-heavy-path/zero-debt': 'error' },
  },
  {
    files: ['electron/**/*.{ts,tsx,mts,cts}'],
    ignores: [...TEST_IGNORES, FFMPEG_PROCESS_OWNER, ...DIRECT_FFMPEG_LAUNCH_BASELINE],
    plugins: { 'w2-ffmpeg-owner': { rules: { 'single-owner': ffmpegProcessOwnerRule } } },
    rules: { 'w2-ffmpeg-owner/single-owner': 'error' },
  },
  {
    files: [
      'src/workbench/generationCanvas/**/*.{ts,tsx}',
      'src/workbench/project/**/*.{ts,tsx}',
      'electron/capabilityCore/**/*.{ts,tsx}',
      'electron/shared/canvas/**/*.{ts,tsx}',
    ],
    ignores: [...TEST_IGNORES, ...CANVAS_EDGE_WRITERS],
    plugins: { 'w2-canvas-edges': { rules: { 'single-owner': canvasEdgeWritersRule } } },
    rules: { 'w2-canvas-edges/single-owner': 'error' },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: [...TEST_IGNORES, 'src/workbench/ai/lane/laneCommandFailure.ts'],
    plugins: { 'w2-error-surface': { rules: { 'no-diagnostic-sink': errorSurfaceDiagnosticSinkRule } } },
    rules: { 'w2-error-surface/no-diagnostic-sink': 'error' },
  },
]
