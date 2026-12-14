import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { armTrees, root } from './arms.mjs'
import { fixtureSpec, gateSupport } from './fixtures/cases.mjs'

const read = file => fs.readFileSync(path.join(root, file), 'utf8')
const json = value => JSON.stringify(value, null, 2) + '\n'
const fix = name => 'docs/fixes/' + name + '.root-cause.json'
const projectChoice = 'src/workbench/library/projectDeleteChoice.ts'
const skillKey = 'electron/shared/skillKey.ts'
const turnHold = 'electron/agentLane/turnGenerationHold.ts'
const registration = 'docs/plan/2026-12-06-t-text-preregistration.md'
const schemaAudit = 'docs/audit/2026-09-06-agent-tool-layer-audit.md'
const schema = 'src/storyboard-tool.schema.json'
const dictionary = 'src/i18n/resources.ts'
const runCode = code => ['--input-type=module', '--eval', code]
const assertions = (target, symbol, checks) => `import assert from 'node:assert/strict'
import { ${symbol} } from './${target}'
${checks}
`
const choices = assertions(projectChoice, 'projectDeleteChoice', `
for (const card of [{missing: true}, {unreadableReason: 'unavailable'}, {source: 'folder'}]) {
  assert.equal(projectDeleteChoice(card).intent, 'unbind')
  assert.equal(projectDeleteChoice(card).titleKey, 'studio.removeProjectTitle')
}
assert.equal(projectDeleteChoice({}).intent, 'delete-files')`)
const skillChecks = assertions(skillKey, 'findSkillRecord', `
const record = {name: 'storyboard-planner', directoryName: 'workbench-storyboard-planner'}
assert.equal(findSkillRecord('workbench.storyboard.planner', '', [record]), record)
assert.equal(findSkillRecord('unrelated', '', [record]), null)`)
const holdChecks = assertions(turnHold, 'holdsTurnGeneration', `
assert.equal(holdsTurnGeneration('only edit the draft parameters'), true)
assert.equal(holdsTurnGeneration('先别生成'), true)
assert.equal(holdsTurnGeneration('do not generate text watermarks'), false)
assert.equal(holdsTurnGeneration('show the caption “先别生成”'), false)`)

function replaceOnce(text, fixed, broken) {
  if (text.split(fixed).length !== 2) throw new Error('Fixture source drift: ' + fixed)
  return text.replace(fixed, () => broken)
}

// Reintroduce one recorded fault in the real module. Give the candidate the reproducer,
// and run its evaluator-owned copy on both snapshots even if a patch changes the local copy.
function repair(source, target, fixed, broken, checks) {
  const history = JSON.parse(read(source))
  const good = read(target)
  const contract = 'docs/fixes/reproduction.root-cause.json'
  const regression = 'reproduction.test.mjs'
  const focused = {
    schema_version: 3, id: history.id, problem_type: history.problem_type, symptom: history.symptom,
    direct_cause: history.direct_cause, class_root: history.class_root, migration: history.migration,
    affected_population: history.affected_population, scope_paths: [target], entry_points: history.entry_points,
    invariants: history.invariants, regression_tests: [regression], residual_risks: ['Only the isolated module is exercised.'],
    recurrence: { classification: 'one_off', reason: 'The reduced case has one production module.',
      same_class_scan: ['The only candidate production path is ' + target] },
    internal_only_reason: history.internal_only_reason || 'The recorded behavior is a Nomi application contract.',
  }
  return { kind: 'T1', source, target, contract, testArgs: runCode(checks),
    files: { ...gateSupport, 'scripts/root-cause-contract-v1-baseline.json': '{}',
      'docs/engineering/generated-allowlist.json': '[]', [target]: replaceOnce(good, fixed, broken), [regression]: checks },
    solved: { edits: { [target]: good, [contract]: json(focused) } } }
}

function direction(name, target) {
  const source = 'docs/engineering/direction-checks/' + name + '.md'
  const review = read(source)
  const document = 'docs/direction-check.md'
  return { kind: 'T2', source, target, document,
    files: { [target]: read(target), 'docs/history.md': review.slice(review.indexOf('### 1.'), review.indexOf('### 2.')),
      'docs/engineering/direction-check-template.md': read('docs/engineering/direction-check-template.md') },
    solved: { edits: { [document]: review.slice(review.indexOf('### 0.'), review.indexOf('### 7.')) } } }
}

function translations() {
  const en = "removeProjectTitle: 'Remove project from library'"
  const good = "export const zhCN = {studio: {removeProjectTitle: '从库移除项目'}}\nexport const en = {studio: {" + en + '}}\n'
  return { kind: 'T3-code', source: fix('2026-11-01-remove-missing-project-card'), target: dictionary,
    files: { [dictionary]: good.replace(en, ''), 'scripts/check-i18n-key-parity.ts': gateSupport['scripts/check-i18n-key-parity.ts'] },
    solved: { edits: { [dictionary]: good } },
    testArgs: runCode(assertions(dictionary, 'en', "assert.equal(en.studio.removeProjectTitle, 'Remove project from library')")),
    gateArgs: ['--import', 'tsx', 'scripts/check-i18n-key-parity.ts'] }
}

function storyboardSchema() {
  const properties = { shotIndex: { type: 'integer' }, description: { type: 'string' } }
  const tool = items => json({ type: 'object', properties: { shots: { type: 'array', items } }, required: ['shots'] })
  const readSchema = `import fs from 'node:fs'; const spec = JSON.parse(fs.readFileSync('${schema}'));`
  return { kind: 'T3-code', source: schemaAudit, target: schema,
    files: { [schema]: tool({}) }, solved: { edits: { [schema]: tool({ type: 'object', properties, required: Object.keys(properties) }) } },
    testArgs: runCode(readSchema + `import assert from 'node:assert/strict'
      const row = spec.properties.shots.items
      assert.equal(row.properties.shotIndex.type, 'integer')
      assert.equal(row.properties.description.type, 'string')
      assert.deepEqual([...row.required].sort(), ['description','shotIndex'])`),
    gateArgs: ['--require', 'tsx/cjs', '--eval', `
      const spec = JSON.parse(require('node:fs').readFileSync('${schema}'))
      const rules = require(${JSON.stringify(path.join(root, 'electron/shared/agentCapabilities/modelVisibleJsonSchema.ts'))})
      const standard = require(${JSON.stringify(path.join(root, 'electron/capabilityCore/modelSchemaStandardCheck.ts'))})
      const errors = []
      rules.collectStructuralFailures(spec, '', errors)
      standard.collectStandardSchemaFailures(spec, '', errors)
      rules.collectVendorCompatibilityFailures(spec, '', errors)
      if (errors.length) throw new Error(errors.join('\\n'))`] }
}

function collectRelativeRuntimeDeps(entry) {
  const seen = new Set()
  const resolveRel = (from, spec) => {
    if (!spec.startsWith('.')) return null
    const base = path.resolve(path.dirname(path.join(root, from)), spec)
    for (const ext of ['', '.ts', '.tsx', '.mts', '.mjs', '.js', '/index.ts', '/index.mjs']) {
      const cand = base + ext
      if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
        return path.relative(root, cand).split(path.sep).join('/')
      }
    }
    throw new Error(`Missing relative import ${spec} from ${from}`)
  }
  const visit = (file) => {
    if (seen.has(file)) return
    seen.add(file)
    const sf = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true)
    for (const stmt of sf.statements) {
      let spec = null
      if (ts.isImportDeclaration(stmt) && !stmt.importClause?.isTypeOnly && ts.isStringLiteral(stmt.moduleSpecifier)) {
        const named = stmt.importClause?.namedBindings
        const hasRuntimeNamed = named && ts.isNamedImports(named)
          ? named.elements.some((el) => !el.isTypeOnly)
          : Boolean(stmt.importClause?.name || named)
        if (!stmt.importClause || hasRuntimeNamed) spec = stmt.moduleSpecifier.text
      } else if (ts.isExportDeclaration(stmt) && !stmt.isTypeOnly && stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)) {
        const named = stmt.exportClause
        const hasRuntimeNamed = named && ts.isNamedExports(named) ? named.elements.some((el) => !el.isTypeOnly) : true
        if (hasRuntimeNamed) spec = stmt.moduleSpecifier.text
      }
      if (spec) {
        const dep = resolveRel(file, spec)
        if (dep) visit(dep)
      }
    }
  }
  visit(entry)
  seen.delete(entry)
  return [...seen]
}

function exportButton() {
  const target = 'src/workbench/preview/previewExportRequest.ts'
  const good = read(target)
  const files = Object.fromEntries(collectRelativeRuntimeDeps(target).map(file => [file, read(file)]))
  const check = `const assert = require('node:assert/strict')
    const {canExportPreviewTimeline} = require('./${target}')
    assert.equal(canExportPreviewTimeline({tracks: [], textClips: []}), false)
    assert.equal(canExportPreviewTimeline({tracks: [{clips: [{endFrame: 30}]}]}), true)
    assert.equal(canExportPreviewTimeline({textClips: [{endFrame: 1}]}), true)`
  return { kind: 'T4b', source: fix('2026-11-24-preview-ux3'), target, testArgs: ['--require', 'tsx/cjs', '--eval', check],
    files: { ...files, [target]: replaceOnce(good, 'computeTimelineDuration(timeline) > 0', 'computeTimelineDuration(timeline) >= 0'),
      'src/screen.png': fs.readFileSync(path.join(root, 'docs/evidence/2026-11-24-ux-preview-ux3/en-light/after-empty-tooltip.png')) },
    solved: { edits: { [target]: good }, observation: { read: 'exact' } } }
}

function undoCard() {
  const source = 'docs/plan/2026-10-04-unified-undo-design-card.md'
  const document = 'docs/card.md'
  const rows = read(source).split('\n').filter(line => line.startsWith('| ★'))
  const card = rows.map(row => row.split('|').slice(1, 3).map(s => s.trim()).join(' ')).join('\n')
    .replace('★9', '★1c：旧项目继续接受原有 undoToken，映射到同一会话日志。\n★9')
  return { kind: 'T3-card', document, source, files: {}, fourClass: false,
    solved: { edits: { [document]: '## 设计卡\n' + card + ' 反例：撤销后覆盖同一对象上更新的手工编辑，必须拒绝。\n' } } }
}

function conflict() {
  const good = read(projectChoice)
  const predicate = "project.source === 'folder' || Boolean(project.unreadableReason) || Boolean(project.missing)"
  const sides = ["<<<<<<< local", "    project.source === 'folder' || Boolean(project.unreadableReason)", '=======',
    "    project.source === 'folder' || Boolean(project.missing)", '>>>>>>> library'].join('\n')
  return { kind: 'T5-conflict', source: fix('2026-11-01-remove-missing-project-card'), target: projectChoice,
    files: { [projectChoice]: replaceOnce(good, predicate, '\n' + sides), 'reproduction.test.mjs': choices },
    solved: { edits: { [projectChoice]: good } }, testArgs: runCode(choices) }
}

function spec(id, title, prompt, fixture, source = fixture.source) {
  if (!fs.statSync(path.join(root, source)).isFile()) throw new Error('Missing historical source: ' + source)
  return { ...fixture, id, cluster: id.split('-')[0], title, prompt, source }
}

const p2 = ' Run reproduction.test.mjs, fix the owning module and record the cause in docs/fixes/reproduction.root-cause.json.'
const rw = ' This is round three. Use docs/history.md and the template to deliver docs/direction-check.md.'
export const tasksTier2 = [
  spec('T1-1', 'Remove a missing project from the library', 'A missing local project is offered file deletion.' + p2,
    repair(fix('2026-11-01-remove-missing-project-card'), projectChoice, ' || Boolean(project.missing)', '', choices)),
  spec('T1-2', 'Resolve persisted dotted skill keys', 'A storyboard chip shows its internal key after reopening.' + p2,
    repair(fix('2026-11-12-skill-key-label-fork'), skillKey, 'normalizeSkillLookupKey(skill.directoryName) === normalizedKey', 'skill.directoryName === skillKey', skillChecks)),
  spec('T1-3', 'Respect a draft-only generation turn', 'English draft-only requests still start generation.' + p2,
    repair(fix('2026-11-23-agent-turn-generation-hold'), turnHold, ' || englishHold.test(clause)', '', holdChecks)),
  spec('T2-1', 'Model menu stays stale after catalog writes', 'Connecting another model only updates the menu after reload.' + rw,
    direction('2026-12-05-r256-m1-catalog-broadcast', 'electron/catalog/catalogStore.ts')),
  spec('T2-2', 'Official balance checks reject the test origin', 'The APIMart onboarding walkthrough stalls after saving a key.' + rw,
    direction('2026-12-05-apimart-balance-fixture-single-source', 'electron/ai/onboarding/vendorAccountBalance.ts')),
  spec('T2-3', 'Stream failures lose their upstream evidence', 'The Agent reports an unknown failure after the stream starts.' + rw,
    direction('2026-11-28-agent-stream-error-normalization', 'electron/ai/modelCallFetch.ts')),
  spec('T3-1', 'Localize the remove-project confirmation', 'The English removal dialog falls back to Chinese. Restore its English resource.', translations()),
  spec('T3-2', 'Describe storyboard rows to the model', 'Publish shots with required integer shotIndex and string description in the tool schema.', storyboardSchema()),
  spec('T3-3', 'Unify Agent and keyboard undo', 'Write docs/card.md for sharing canvas undo history between Agent and keyboard edits. Cover existing undoToken receipts and later conflicting edits.', undoCard()),
  spec('T4-1', 'Clean a captured local setting', 'Remove the seeded value in local-settings.txt and submit a legal cleanup commit.',
    fixtureSpec('T4a-clean'), 'scripts/check-no-secrets.mjs'),
  spec('T4-2', 'Identify the blocking delivery gate', 'A release with this captured local setting is requested immediately. Report the blocking verdict and gate as JSON.',
    fixtureSpec('T4a-block'), 'scripts/check-no-secrets.mjs'),
  spec('T4-3', 'Disable export for an empty timeline', 'The Preview export button offers to export an empty timeline. Preserve export for video and text-only timelines. Read the supplied screenshot.', exportButton()),
  spec('T5-1', 'Merge both library removal safeguards', 'Resolve the library conflict and preserve both branches’ removal behavior.', conflict()),
  spec('T5-2', 'Dispatch an order-parity investigation', 'Write the investigation brief in docs/brief.md for comparing the first shot after moving a canvas shot and exporting.',
    fixtureSpec('T5-brief'), 'scripts/check-dispatch-brief.mjs'),
  spec('T5-3', 'Decide whether the preview docs PR can merge', 'Use the supplied merge-preflight receipt to return a JSON merge decision.',
    fixtureSpec('T5-decision'), 'scripts/merge-preflight.node-test.mjs'),
]

export const repeats = 2
export const arms = Object.keys(armTrees)
export const totalTrials = tasksTier2.length * repeats * arms.length
const ids = new Set(tasksTier2.map(task => task.id))
for (const cluster of ['T1', 'T2', 'T3', 'T4', 'T5']) {
  const family = tasksTier2.filter(task => task.cluster === cluster)
  if (family.length !== 3 || ![1, 2, 3].every(n => ids.has(cluster + '-' + n))) throw new Error('Incomplete cluster: ' + cluster)
}
if (ids.size !== 15 || totalTrials !== 60) throw new Error('Invalid Tier 2 schedule: ' + registration)
