// 规则行用到的认法和简写；行本身在 one-home-rows*.mjs。
export const SLOT = '/^(first_frame|last_frame|image_ref|video_ref|audio_ref|source_video|character_ref)$/'
export const MEDIA = '/^(image|video|audio)$/'
export const URL_KEY = '/^[A-Za-z_]*([uU]rls?|URLs?)$/'
export const REF_KEY = /^(first_?[fF]rame(_u|U)rl|last_?[fF]rame(_u|U)rl|reference_?[iI]mages?((_u|U)rls?)?|image_urls?|imageUrls?|reference_?[vV]ideos?((_u|U)rls?)?|reference_?[aA]udios?((_u|U)rls?)?)$/
export const slotKey = `:matches([key.name=${SLOT}], [key.value=${SLOT}])`
export const mediaKey = `:matches([key.name=${MEDIA}], [key.value=${MEDIA}])`
export const call = (names) => `CallExpression[callee.name=/^(${names})$/]`
export const named = (names) => `:matches(FunctionDeclaration[id.name=/^(${names})$/], VariableDeclarator[id.name=/^(${names})$/])`

export const bare = (node) => node && ['ChainExpression', 'TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression'].includes(node.type) ? bare(node.expression) : node
export const propertyName = (node) => { const it = bare(node); return it?.type === 'MemberExpression' && !it.computed ? it.property.name : '' }
export const NUMERIC = (node) => node?.type === 'Literal' && typeof node.value === 'number'

/** 同一个名字在 import / export 里会以两个节点出现在同一处，只算一次。 */
export const identifiers = (names) => (context, message) => {
  const seen = new Set()
  return {
    Identifier(node) {
      if (!names.test(node.name) || seen.has(node.range[0])) return
      seen.add(node.range[0])
      context.report({ node, message })
    },
  }
}

/** 一串写死的名字里出现两个以上参考图键 = 自己列了一份。 */
export const referenceKeyList = (context, message) => {
  const check = (node, items) => {
    if (items.filter((item) => typeof item?.value === 'string' && REF_KEY.test(item.value)).length >= 2) context.report({ node, message })
  }
  return { ArrayExpression: (node) => check(node, node.elements), CallExpression: (node) => check(node, node.arguments) }
}

/** 同一个「或 / 与」里同时问到这两个状态 = 自己判了一遍。 */
export const asksBoth = (first, second, keep = () => true) => (context, message) => {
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

export const sizeGuess = (context, message) => ({
  LogicalExpression(node) {
    const left = bare(node.left)
    if (node.operator === '&&' || !NUMERIC(node.right) || node.right.value < 100 || node.right.value > 999) return
    if (!/^(width|height)$/.test(propertyName(left))) return
    const owner = bare(left.object)
    if ((owner.name ?? propertyName(owner)) === 'size') context.report({ node, message })
  },
})

export const HAN = /[\u4e00-\u9fff]/
export const hasHan = (node) => {
  if (!node || typeof node.type !== 'string') return false
  if (node.type === 'Literal') return typeof node.value === 'string' && HAN.test(node.value)
  if (node.type === 'TemplateElement') return HAN.test(node.value.raw)
  return Object.entries(node).some(([key, value]) => key !== 'parent' && [value].flat().some((item) => item && typeof item === 'object' && hasHan(item)))
}
export const hardChinese = (context, message) => {
  const check = (node) => { if (hasHan(node)) context.report({ node, message }) }
  return {
    'NewExpression[callee.name="PreSendError"]': check,
    'VariableDeclarator[id.name=/^missing(Reference|File)$/]': check,
    'CallExpression[callee.name="tagNomiError"][arguments.0.value="asset-invalid"]': check,
  }
}

export const jobId = (context, message) => ({
  TemplateLiteral(node) {
    const parts = node.quasis.map((quasi) => quasi.value.raw)
    if (/^generation:$/.test(parts[0]) && parts[1] === ':' && parts[2] === ':' && parts[3]?.startsWith(':attempt-')) context.report({ node, message })
  },
})

export const imageAddress = (context, message) => ({
  Literal(node) {
    if (node.regex && /^\^\(\??:?https\?:.{0,20}nomi-local/.test(node.regex.pattern)) context.report({ node, message })
  },
})

const BASE_URL_NAME = /baseUrl/i
const mentionsBaseUrl = (node) => {
  const it = bare(node)
  if (!it) return false
  if (it.type === 'Identifier') return BASE_URL_NAME.test(it.name)
  if (it.type === 'MemberExpression') return (!it.computed && BASE_URL_NAME.test(it.property.name)) || mentionsBaseUrl(it.object)
  if (it.type === 'CallExpression') return mentionsBaseUrl(it.callee) || it.arguments.some(mentionsBaseUrl)
  if (it.type === 'NewExpression') return it.arguments.some(mentionsBaseUrl)
  if (it.type === 'LogicalExpression') return mentionsBaseUrl(it.left) || mentionsBaseUrl(it.right)
  return false
}
const isEmptyOrLiteral = (node) => {
  const it = bare(node)
  return !it || it.type === 'Literal' || (it.type === 'Identifier' && it.name === 'undefined')
}
const isHostScopeCall = (node) => {
  const it = bare(node)
  return it?.type === 'CallExpression' && bare(it.callee)?.name === 'connectionHostScope'
}
const isBaseUrlOrigin = (node) => {
  const it = bare(node)
  return it?.type === 'MemberExpression' && !it.computed && it.property.name === 'origin'
    && bare(it.object)?.type === 'NewExpression' && bare(it.object).callee?.name === 'URL'
    && bare(it.object).arguments.some(mentionsBaseUrl)
}

/** 两个连接地址是不是同一个（原样比 / 去尾斜杠比 / 抽 origin 比 / 比 connectionHostScope）只归 builtinVendorIdentity。 */
export const baseUrlCompare = (context, message) => ({
  BinaryExpression(node) {
    if (!/^[!=]==$/.test(node.operator)) return
    if (isEmptyOrLiteral(node.left) || isEmptyOrLiteral(node.right)) return
    if ((mentionsBaseUrl(node.left) && mentionsBaseUrl(node.right))
      || isHostScopeCall(node.left) || isHostScopeCall(node.right)
      || isBaseUrlOrigin(node.left) || isBaseUrlOrigin(node.right)) {
      context.report({ node, message })
    }
  },
})

export const DESIGN = { 'src/design/**': '主人自己' }
export const any = (files) => Object.fromEntries(Object.entries(files).map(([file, why]) => [file.includes('/') ? file : `**/${file}`, why]))
export const WORKBENCH_CANVAS = 'src/workbench/generationCanvas'
export const FILM = ['src/workbench/timeline', 'src/workbench/preview', `${WORKBENCH_CANVAS}/nodes/ClipNodePreview.tsx`, 'electron/export']
export const DONE_EXCEPT = any({ 'productionShotPhase.ts': '主人自己', 'decideShotClaim.ts': '每种状态都列全了，少一种编译不过', 'productionRunE2eFixture.ts': '走查用的固定件' })
export const DONE_OWNERS = ['electron/shared/productionShotPhase.ts']
export const ABOUT_ARTIFACT = /artifact\.|candidate\.status|value\.status/

export const MENU = '卡片菜单放哪'
export const MODEL = '模型能选什么'
export const REFS = '放上去的参考图'
export const PROJECT = '项目的存和读'
export const SEND = '真发给供应商的是什么'
export const PRICE = '花多少钱'
export const FILMS = '剪辑'
export const STORY = '分镜和剧本'
export const STATE = '这一镜跑到哪了'
export const VERIFY = '我们自己怎么验'
export const CONNECT = '接一个模型'
export const row = (id, block, name, owners, files, check, except) => ({ id, block, name, owners: [owners].flat(), files, except, ...(typeof check === 'function' ? { create: check } : { selectors: [check].flat() }) })
export const inOwnerToo = (it, ...extra) => { if (extra.length) throw new Error(`one-home/${it.id} 后面的行被括号吞掉了`); return { ...it, checkOwner: true } }
