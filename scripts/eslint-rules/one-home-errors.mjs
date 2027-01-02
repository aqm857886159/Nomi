// 「出错怎么说」那三行：要看得比选择器远一点（这句报错最后去了哪、认的是谁的话），所以单独写。

const SAY_IT = /^(classify\w*|describe\w*|decideProblem|stripNomiErrorCode|\w*[fF]ailureCopy|\w*FailureText)$/
const SHOWS = /^(set\w*Error|setTest|setDetail|setState|report\w*|notify|present\w*|on(Error|Feedback)|say|show|showFeedback|t|translate)$/
const SHOWN_KEYS = /^(message|error|errorMessage)$/
const ERROR_NAME = /^(msg|message|reason|err|stderr|diagnostic|errorMessage|errorText|error|failure|\w+(Message|Error|Reason))$/
const ERROR_PROPERTY = /^(message|stderr|reason|errorMessage)$/
const LOOSE_NAME = /^(text|raw|rawText|detail|lower|output|combined)$/
const ERROR_WORDS = /fail|error|timeout|timed|quota|rate.?limit|not.?found|too large|unauthori|forbidden|login|sign.?in|denied|abort|expired|refused|401|403|404|429|ENOENT|ENOSPC|失败|超时|登录|余额|过期|不支持|无法|interrupted|cancell|unknown/i
// 认编号的写法不算认话：正则在核对编号长什么样（^[…]、^前缀_[…]），或者 startsWith 一个编号前缀（ANTIGRAVITY_）。
const SHAPE_CHECK = /^\^[A-Z_]*\[/
const CODE_PREFIX = /^[A-Z0-9_]+_$/
// 系统错误号（EACCES…）和浏览器错误号（ERR_…）是代号不是话。
const CODES_ONLY = (words) => /^(\\b)?\(?(E[A-Z]{3,}|ERR_)/.test(words) && !/[a-z\u4e00-\u9fff]/.test(words.replace(/\\[a-zA-Z]/g, ''))

const calleeName = (node) => node.type === 'Identifier' ? node.name
  : node.type === 'MemberExpression' && !node.computed ? node.property.name : ''
const bare = (node) => node && (node.type === 'ChainExpression' || node.type === 'TSAsExpression' || node.type === 'TSNonNullExpression') ? bare(node.expression) : node

/** 这个表达式装的是不是一句报错；loose = 名字太泛（text / raw），要靠认的那些词才能判。 */
function holds(node, loose) {
  const it = bare(node)
  if (!it) return false
  if (it.type === 'Identifier') return ERROR_NAME.test(it.name) || (loose && LOOSE_NAME.test(it.name))
  if (it.type === 'MemberExpression') return !it.computed && (ERROR_PROPERTY.test(it.property.name) || (loose && LOOSE_NAME.test(it.property.name)))
  if (it.type === 'ConditionalExpression') return holds(it.consequent, loose) || holds(it.alternate, loose)
  if (it.type === 'LogicalExpression') return holds(it.left, loose) || holds(it.right, loose)
  if (it.type === 'CallExpression') {
    if (calleeName(it.callee) === 'String') return it.arguments.some((arg) => holds(arg, true) || bare(arg)?.type === 'Identifier')
    return it.callee.type === 'MemberExpression' && /^(toLowerCase|toUpperCase|trim|slice)$/.test(calleeName(it.callee)) && holds(it.callee.object, loose)
  }
  return false
}

/** 认字：正则 .test(报错) / 报错.match(正则) / 报错.includes|startsWith('…')。 */
function recogniseByText(context, message) {
  return {
    CallExpression(node) {
      if (node.callee.type !== 'MemberExpression') return
      const method = calleeName(node.callee)
      const first = node.arguments[0]
      let subject
      let words
      let loose = false
      if (method === 'test' && node.callee.object.regex) { subject = first; words = node.callee.object.regex.pattern; loose = ERROR_WORDS.test(words) }
      else if (method === 'match' && first?.regex) { subject = node.callee.object; words = first.regex.pattern; loose = ERROR_WORDS.test(words) }
      // includes / startsWith 到处都是（查列表、查前缀），只认明确叫 message / error 的那几个名字。
      else if ((method === 'includes' || method === 'startsWith') && typeof first?.value === 'string' && first.value.length > 2) { subject = node.callee.object; words = first.value }
      if (subject && !SHAPE_CHECK.test(words) && !CODE_PREFIX.test(words) && !CODES_ONLY(words) && holds(subject, loose)) context.report({ node, message })
    },
  }
}

function rawErrorOnScreen(context, message) {
  return {
    ConditionalExpression(node) {
      const { test, consequent } = node
      if (test.type !== 'BinaryExpression' || test.operator !== 'instanceof' || !/Error$/.test(test.right.name ?? '')) return
      const picked = bare(consequent)
      if (picked?.type !== 'MemberExpression' || picked.property.name !== 'message') return
      for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
        if (/Function|Statement$/.test(parent.type) && parent.type !== 'ExpressionStatement') return
        if (parent.type === 'CallExpression' && parent.callee !== child) {
          const name = calleeName(parent.callee)
          if (SAY_IT.test(name)) return
          if (SHOWS.test(name)) return context.report({ node, message })
        }
        if (parent.type === 'Property' && parent.value === child && SHOWN_KEYS.test(parent.key.name ?? '')) return context.report({ node, message })
      }
    },
  }
}

// 认的是供应商、系统、外部程序回来的话的那些文件；它们归 vendorFailure / generationFailureDetect。其余文件里认字 = 认我们自己抛的话。
const OUTSIDE_WORDS = ['electron/ai/antigravityConnection.ts', 'electron/ai/antigravityProcess.ts', 'electron/ai/antigravityProtocol.ts',
  'electron/catalog/dreaminaCodec.ts', 'electron/catalog/dreaminaCli.ts', 'electron/catalog/dreaminaLoginIpc.ts', 'src/ui/onboarding/DreaminaMemberCard.tsx', 'electron/comfyuiProbe.ts',
  'electron/systemProxy.ts', 'src/config/modelCatalogStatus.ts', 'src/workbench/generationCanvas/runner/catalogTaskPolling.ts', 'electron/catalog/codexCli.ts']

// 认的不是我们能管的话：系统错误码、浏览器、pi、ffmpeg、参数检查库、加密库、JS 语法错。
const NOT_OURS_TO_NAME = Object.fromEntries(['**/generationFailureDetect.ts', '**/vendorFailure.ts', '**/nomiErrorCodes.ts', '**/networkErrorDetails.ts',
  '**/outboundDispatchEvidence.ts', '**/projectTrash.ts', '**/chunkBoundary.tsx', '**/rendererLog.ts', '**/exportTypes.ts', '**/projectDeleteIntent.ts',
  '**/projectLocation.ts', '**/laneHostDrive.mts', '**/laneSkillCatalog.mts', '**/toolInputIssues.ts', '**/security.ts', '**/customCallSandbox.ts',
  '**/renderFilm.ts', '**/filmMeasure.ts', '**/generatedMediaDecode.ts', '**/videoImportNormalize.ts'].map((file) => [file, '认的是别人的原话']))
NOT_OURS_TO_NAME['**/capabilityErrorProjection.ts'] = '认的是有没有把内部细节漏出去'

export const errorTextRules = [
  { id: 'raw-error-on-screen', block: '出错怎么说', name: '报错原文直接送上屏幕', owners: ['src/workbench/project/projectOperationFailureText.ts', 'electron/shared/observability/errorTaxonomy.ts'],
    files: ['src'], except: { '**/*.worker.ts': '后台线程不上屏' }, create: rawErrorOnScreen },
  { id: 'own-error-by-text', block: '出错怎么说', name: '认我们自己抛的话靠认字', owners: ['electron/shared/nomiErrorCodes.ts'],
    files: ['src', 'electron'], except: { ...NOT_OURS_TO_NAME, ...Object.fromEntries(OUTSIDE_WORDS.map((file) => [file, '归下一行'])) }, create: recogniseByText },
  { id: 'vendor-error-by-text', block: '出错怎么说', name: '外面回来的额度、登录、超时、断网各写一套字去认', owners: ['electron/shared/generationFailureDetect.ts', 'electron/shared/vendorFailure.ts'],
    files: OUTSIDE_WORDS, create: recogniseByText },
]
