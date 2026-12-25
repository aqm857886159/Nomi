import { MODEL_ARCHETYPES } from '../modelArchetypes/builtInCatalog'
import { isShotWrite } from './isShotWrite'
import { toPublishedJsonSchema } from './modelVisibleJsonSchema'
import { writeVerbs } from './verbs/writeVerbs'

export const isShotWriter = (name: unknown) => typeof name === 'string' && isShotWrite(name)

let declarations: ReturnType<typeof writeVerbs> | undefined
function shotVerbs() {
  return declarations ??= writeVerbs().filter(verb => isShotWriter(verb.name))
}

// 只读内置声明。不能把创作者接入的模型、工具入参或错误原文加进词表。
let closed: Set<string> | undefined
function fields() {
  if (closed) return closed
  // The compiler still reports parameters.<key> after projection.
  const names = new Set<string>(['parameters'])
  function collect(schema: unknown): void {
    if (!schema || typeof schema !== 'object') return
    for (const [key, child] of Object.entries(schema)) {
      if (key === 'properties' && child && typeof child === 'object') {
        for (const name of Object.keys(child)) names.add(name)
      }
      collect(child)
    }
  }
  for (const verb of shotVerbs()) collect(toPublishedJsonSchema(verb.schema))
  for (const { modes } of MODEL_ARCHETYPES) for (const mode of modes) {
    for (const control of [...mode.params, ...Object.values(mode.vendorParams ?? {}).flat()]) names.add(control.key)
  }
  return closed = names
}

/** 只出叶子名。未知前缀即使以 .prompt 等合法词结尾也不能通过。 */
export function shotDiagnosticField(path: string): string {
  const keys = path.replace(/\[(\d+)\]/g, '.$1').split('.')
  const field = keys.at(-1)!
  return fields().has(field) && keys.every(key => fields().has(key) || /^\d+$/.test(key)) ? field : 'unknown_field'
}

function containsUnknownField(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(containsUnknownField)
  if (!value || typeof value !== 'object') return false
  return Object.entries(value).some(([key, child]) => {
    if (!fields().has(key)) return true
    // The option key is a value on the model face. Check it before either
    // diagnostics channel includes the turn's free text, even after success.
    if (key === 'name') return typeof child !== 'string' || !fields().has(child)
    if (key === 'reset') return !Array.isArray(child) || child.some(item => !fields().has(item))
    return containsUnknownField(child)
  })
}

/** 参数槽被写成字符串时没法可靠判断里面的设置名。无法按原工具读回的回合只给结构。 */
export function containsPrivateShotKey(name: string, value: unknown): boolean {
  const verb = shotVerbs().find(entry => entry.name === name)
  return !verb?.schema.safeParse(value).success || containsUnknownField(value)
}
