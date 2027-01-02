// 一件事只留一处写法：其余 55 条已迁至 .semgrep/one-home/（pnpm run semgrep），
// 这里只留 Semgrep 无法在不放松判据的前提下表达的 8 条（向上遍历父链 / 递归表达式树 / 任意长度数组全称量化 / 忽略注释的递归汉字扫描）。
// 主人文件挪走或删掉时这里直接抛错，不会让规则指着一个不存在的地方、悄悄数成 0。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { builtinRules } from 'eslint/use-at-your-own-risk'
import { errorTextRules } from './one-home-errors.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const CODE = '{ts,tsx,mts,cts,js,mjs,cjs}'
const NOT_PRODUCT = ['**/*.test.*', '**/*.spec.*', '**/*.node-test.*', '**/__tests__/**', '**/testkit/**', '**/*.testkit.*',
  '**/*TestUtils*', '**/tests/**', '**/siteDemo/**', '**/i18n/**', 'src/devlab/**']
const toGlob = (entry) => (/\.\w+$/.test(entry) ? entry : `${entry.replace(/\/$/, '')}/**/*.${CODE}`)

const SLOT = '/^(first_frame|last_frame|image_ref|video_ref|audio_ref|source_video|character_ref)$/'
const bare = (node) => node && ['ChainExpression', 'TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression'].includes(node.type) ? bare(node.expression) : node
const propertyName = (node) => { const it = bare(node); return it?.type === 'MemberExpression' && !it.computed ? it.property.name : '' }
const any = (files) => Object.fromEntries(Object.entries(files).map(([file, why]) => [file.includes('/') ? file : `**/${file}`, why]))
const row = (id, block, name, owners, files, check, except) => ({
  id, block, name, owners: [owners].flat(), files, except, ...(typeof check === 'function' ? { create: check } : { selectors: [check].flat() }),
})

/** 同一个「或 / 与」里同时问到这两个状态 = 自己判了一遍。 */
const asksBoth = (first, second, keep = () => true) => (context, message) => {
  const compared = (node, into) => {
    const it = bare(node)
    if (it?.type === 'LogicalExpression') { compared(it.left, into); compared(it.right, into) }
    else if (it?.type === 'UnaryExpression') compared(it.argument, into)
    else if (it?.type === 'BinaryExpression' && /^[!=]==?$/.test(it.operator)) {
      for (const side of [it.left, it.right]) if (typeof side.value === 'string') into.push([side.value, it])
    }
    return into
  }
  const report = (node) => { if (keep(context.sourceCode.getText(node))) context.report({ node, message }) }
  return {
    LogicalExpression(node) {
      if (node.parent.type === 'LogicalExpression' || node.parent.type === 'UnaryExpression') return
      const found = compared(node, [])
      if (found.some(([value]) => value === first) && found.some(([value]) => value === second)) report(node)
    },
    ArrayExpression(node) {
      const values = node.elements.map((item) => item?.value)
      if (values.length === 2 && values.includes(first) && values.includes(second)) report(node)
    },
  }
}

const HAN = /[\u4e00-\u9fff]/
const hasHan = (node) => {
  if (!node || typeof node.type !== 'string') return false
  if (node.type === 'Literal') return typeof node.value === 'string' && HAN.test(node.value)
  if (node.type === 'TemplateElement') return HAN.test(node.value.raw)
  return Object.entries(node).some(([key, value]) => key !== 'parent' && [value].flat().some((item) => item && typeof item === 'object' && hasHan(item)))
}
const hardChinese = (context, message) => {
  const check = (node) => { if (hasHan(node)) context.report({ node, message }) }
  return {
    'NewExpression[callee.name="PreSendError"]': check,
    'VariableDeclarator[id.name=/^missing(Reference|File)$/]': check,
    'CallExpression[callee.name="tagNomiError"][arguments.0.value="asset-invalid"]': check,
  }
}

const MEDIA_EXT_TOKEN = /^(?:png|jpe\?g|jpg|jpeg|webp|gif|avif|bmp|svg|ico|tiff\?|tif|tiff|heic|heif|mp4|webm|mov|m4v|ogv|avi|mkv|mpeg|mp3|wav|m4a|aac|ogg|oga|flac|opus|weba|glb)$/i

/** 正则字面量里同时列出两个以上媒体后缀分组 = 另写了一套按后缀认类型。 */
const mediaExtRegex = (context, message) => ({
  Literal(node) {
    if (!node.regex) return
    for (const match of node.regex.pattern.matchAll(/\\\.\((?:\?:)?([^()]+)\)/g)) {
      const tokens = match[1].split('|').map((item) => item.trim()).filter(Boolean)
      if (tokens.filter((token) => MEDIA_EXT_TOKEN.test(token)).length >= 2) {
        context.report({ node, message })
        return
      }
    }
  },
})

const isCalleeNamed = (node, name) => {
  const callee = bare(node?.callee)
  return (callee?.type === 'Identifier' && callee.name === name)
    || (callee?.type === 'MemberExpression' && !callee.computed && callee.property.name === name)
}

/** `createHash('sha256').update(fs.readFileSync(...))` = 同步整份读入内存算指纹。 */
const syncFileHash = (context, message) => ({
  CallExpression(node) {
    if (propertyName(node.callee) !== 'update') return
    const receiver = bare(node.callee.object)
    if (receiver?.type !== 'CallExpression' || !isCalleeNamed(receiver, 'createHash')) return
    if (receiver.arguments[0]?.value !== 'sha256') return
    const arg = bare(node.arguments[0])
    if (arg?.type === 'CallExpression' && isCalleeNamed(arg, 'readFileSync')) {
      context.report({ node, message })
    }
  },
})

const WORKBENCH_CANVAS = 'src/workbench/generationCanvas'
const DONE_EXCEPT = any({ 'productionShotPhase.ts': '主人自己', 'decideShotClaim.ts': '每种状态都列全了，少一种编译不过', 'productionRunE2eFixture.ts': '走查用的固定件' })
const DONE_OWNERS = ['electron/shared/productionShotPhase.ts']
const ABOUT_ARTIFACT = /artifact\.|candidate\.status|value\.status/

const REMAINING_ROWS = [
  row('slot-kind-list', '放上去的参考图', '哪些格子算图、哪些能放好几张自己列一份', 'electron/shared/modelArchetypes/anchorPolicy.ts', ['src', 'electron'],
    `:not(Property) > ArrayExpression[elements.length>1]:not(:has(> Literal:not([value=${SLOT}]))) > Literal:first-child[value=${SLOT}]`,
    { 'electron/shared/videoCapabilities/**': '档案', ...any({ 'referenceReachability.ts': '带先后顺序', 'crossFieldConstraints.ts': '一个模型自己的约束', 'agnesVideoContract.ts': '一家供应商自己的写法', 'metasoRequestTransforms.ts': '一家供应商自己的写法', 'canvasRead.ts': '给助手看的连线种类', 'directorWrite.ts': '导演台写进哪几种', 'videoAspectSeed.ts': '默认画幅看哪几格', 'headlessReferences.ts': '先放哪一格的顺序', 'frameReferenceMode.ts': '首尾帧换参考的顺序' }) }),
  row('presend-hardcoded-chinese', '真发给供应商的是什么', '发之前拦下来的话写死中文（英文界面也冒中文）', 'electron/i18n.ts', ['electron/catalog'], hardChinese),
  row('shot-busy-again', '这一镜跑到哪了', '这一镜忙不忙自己问（排队和在跑）',
    [`${WORKBENCH_CANVAS}/components/canvasProductionScope.ts`, 'src/workbench/observability/generationFeedback.ts', `${WORKBENCH_CANVAS}/store/nodeRunOutcome.ts`, 'electron/shared/productionShotPhase.ts',
      `${WORKBENCH_CANVAS}/store/runRecordHelpers.ts`, `${WORKBENCH_CANVAS}/runner/generationQueueStore.ts`],
    ['src', 'electron'], asksBoth('queued', 'running'),
    any(Object.fromEntries(['customCallDispatch.ts', 'useGenerationFeedback.ts', 'generationScopeFacts.ts', 'canvasSnapshotNormalizer.ts', 'comfyuiProgressBridge.ts', 'taskCancelRoute.ts', 'sampleFacts.ts', 'regionEditRuns.ts', 'localImageOpPhase.ts', 'storyboardNodeBinding.ts', 'perfScene.ts', 'generationReceiptFacts.ts', 'buildClipFromGenerationNode.ts', 'useNodeImageEditing.ts', 'NodeStageSurface.tsx', 'generationRunController.ts', 'generationPromptChange.ts', 'taskCenterEntries.ts', 'taskCenterHelpers.ts', 'productionGenerationMaterialization.ts', 'productionRunRuntimeEnvelope.ts', 'comfyCandidateTest.ts', 'responseParsing.ts'].map((file) => [file, '问的是另一件事，12-31 逐处看过'])))),
  row('job-done-again', '这一镜跑到哪了', '这笔出好了没有自己列一遍', DONE_OWNERS, ['src', 'electron'], asksBoth('ready', 'adopted', (text) => !ABOUT_ARTIFACT.test(text)), DONE_EXCEPT),
  row('artifact-done-again', '这一镜跑到哪了', '这张成品算好没有自己列一遍', DONE_OWNERS, ['src', 'electron'], asksBoth('ready', 'adopted', (text) => ABOUT_ARTIFACT.test(text)), DONE_EXCEPT),
  row('own-media-ext-regex', '素材存在哪', '按后缀认媒体类型自己写正则', ['electron/shared/contracts/mediaImportPolicy.ts', 'electron/assets/mediaTypes.ts'], ['src', 'electron'],
    mediaExtRegex, {
      'electron/shared/modelArchetypes/**': '供应商模型档案',
      'electron/shared/videoCapabilities/**': '供应商视频模型档案',
      ...any({
        'attentionSoundIpc.ts': '通知音允许的格式',
        'assetKinds.ts': '导演台全景或模型的分法',
        'scratchCleanup.ts': '暂存预览文件名格式',
        'releaseShowcase.ts': '发布展示清单静态资源白名单',
        'skillCuration.ts': '技能打包静态素材路径白名单',
        'comfyuiWorkflowImport.ts': 'ComfyUI 节点参数文件名启发式',
      }),
    }),
  row('own-sync-file-hash', '素材存在哪', '算文件指纹把整份文件同步读进内存', 'electron/assets/assetBytes.ts', ['electron', 'src'],
    syncFileHash),
]

export const ONE_HOME_ROWS = [...errorTextRules, ...REMAINING_ROWS]

export const messageFor = (row) => `${row.name}：这件事归 ${row.owners.join('、')} 管，改成调它。`

export function assertOwnersExist(rows) {
  for (const row of rows) {
    for (const owner of row.owners) {
      if (!fs.existsSync(path.join(REPO_ROOT, owner))) throw new Error(`one-home/${row.id} 的主人不在了：${owner}（改这一行指向新的主人）`)
    }
  }
}
assertOwnersExist(ONE_HOME_ROWS)

const native = builtinRules.get('no-restricted-syntax')
const plugin = {
  rules: Object.fromEntries(ONE_HOME_ROWS.map((row) => [row.id, row.create
    ? { meta: { schema: [] }, create: (context) => row.create(context, messageFor(row)) }
    : native])),
}

export const oneHomeBlocks = ONE_HOME_ROWS.map((row) => ({
  files: row.files.map(toGlob),
  ignores: [...NOT_PRODUCT, ...(row.checkOwner ? [] : row.owners), ...Object.keys(row.except ?? {})],
  plugins: { 'one-home': plugin },
  rules: {
    [`one-home/${row.id}`]: row.create
      ? 'error'
      : ['error', ...row.selectors.map((selector) => ({ selector, message: messageFor(row) }))],
  },
}))
