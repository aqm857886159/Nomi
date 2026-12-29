import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { makeTempDir } from './_test-temp.mjs'
import { conflictId, findConflicts, loadRegisteredIcons, scanButtonIconOverrides, scanIconDictionary, scanIconSemantics, scanUnnamedIconButtons } from './check-icon-semantics.mjs'

function fixture(files) {
  const dir = makeTempDir('icon-semantics-')
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(dir, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content)
  }
  return dir
}

const component = (icons, jsx) => `import { ${icons} } from '@tabler/icons-react'
import { WorkbenchButton, WorkbenchIconButton, ICON_TIERS, ICON_TIER_CLASSES } from '../design'
export const A = (props) => <>${jsx}</>`

test('同一动作跨文件或同一按钮出现两个图标就报冲突，排除容器、状态切换和箭头', () => {
  const root = fixture({
    'src/A.tsx': component('IconLink', "<button aria-label={t('lib.paste')}><IconLink /></button>"),
    'src/B.tsx': component('IconTrashX', "<button aria-label={t('lib.paste')}><IconTrashX /></button>"),
    'src/Dialog.tsx': component('IconCheck, IconTrash', `
      <div role="dialog" aria-label={t('picker.title')} onClick={(e) => e.stopPropagation()}>
        <IconCheck /><IconTrash />
        <button aria-label={t('picker.select')}><IconCheck /></button>
        <button aria-label={t('picker.remove')}><IconTrash /></button>
      </div>`),
    'src/Download.tsx': component('IconDownload, IconLoader2', "<button aria-label={t('asset.download')}>{busy ? <IconLoader2 /> : <IconDownload />}</button>"),
    'src/Toggle.tsx': component('IconPlus, IconX', "<button aria-label={t('toggle.state')}>{open ? <IconX /> : <IconPlus />}</button>"),
    'src/Menu.tsx': component('IconChevronDown, IconVideo', "<button aria-label={t('camera.move')}><IconVideo /><IconChevronDown /></button>"),
    'src/Scene.tsx': component('IconCube, IconMaximize', "<button aria-label={t('scene.open')}><IconCube /><IconMaximize /></button>"),
  })
  const ids = findConflicts(scanIconSemantics(root, ['src'])).map(conflictId)
  assert.deepEqual(ids.sort(), ['lib.paste → IconLink/IconTrashX', 'scene.open → IconCube/IconMaximize'])
})

test('词典排除类型，区分已登记和未登记图标', () => {
  const root = fixture({
    'src/A.tsx': component('IconSquareX', "<button aria-label={t('panel.close')}><IconSquareX /></button>"),
    'src/B.tsx': component('IconTrendingUp', "<button aria-label={t('ref.hot')}><IconTrendingUp /></button>"),
    'src/Types.tsx': "import type { Icon, IconPlus } from '@tabler/icons-react'\nexport type Props = { icon: Icon, add: typeof IconPlus }",
    'docs/design/nomi-design-system.md': `### 语义图标登记
| 语义 | 图标 | 用在哪 |
|---|---|---|
| 正在放量 | \`IconTrendingUp\` | FindReferencePanel |
### 选图规则
不要把 \`IconSquareX\` 当作已登记的关闭图标。`,
  })
  assert.deepEqual([...scanIconDictionary(root, ['src']).keys()].sort(), ['IconSquareX', 'IconTrendingUp'])
  assert.deepEqual([...loadRegisteredIcons(root)], ['IconTrendingUp'])
})

test('只报没有名字的纯图标按钮，包括三元的两支都是图标的情况', () => {
  const root = fixture({
    'src/Trash.tsx': component('IconTrash', '<button type="button" onClick={go}><IconTrash size={14} /></button>'),
    'src/Toggle.tsx': component('IconX, IconPlus', '<button>{open ? <IconX /> : <IconPlus />}</button>'),
    'src/AriaLabel.tsx': component('IconTrash', "<button aria-label={t('a.b')}><IconTrash /></button>"),
    'src/Title.tsx': component('IconTrash', "<button title={t('a.b')}><IconTrash /></button>"),
    'src/Spread.tsx': component('IconTrash', '<button {...props}><IconTrash /></button>'),
    'src/Text.tsx': component('IconPlus', "<button><IconPlus /> {t('a.add')}</button>"),
    'src/NamedToggle.tsx': component('IconX, IconPlus', '<button aria-label="x">{open ? <IconX /> : <IconPlus />}</button>'),
  })
  assert.deepEqual(Object.keys(scanUnnamedIconButtons(root, ['src'])).sort(), ['src/Toggle.tsx', 'src/Trash.tsx'])
})

test('按钮只报图标尺寸和单图标包裹，放过档位、箭头、裸图标和角标', () => {
  const expected = [
    ['size-prop:IconX', '<WorkbenchButton><IconX size={13} />导出</WorkbenchButton>'],
    ['size-prop:IconCheck', '<WorkbenchButton>{busy ? null : <IconCheck stroke={1.8} />}</WorkbenchButton>'],
    ['size-prop:IconPlus', '<WorkbenchButton>{ok && <><IconPlus strokeWidth={2} /></>}</WorkbenchButton>'],
    ['size-prop:IconPlus', '<WorkbenchIconButton label="x" icon={busy ? <IconPlus width={18} /> : <IconX />} />'],
    ['wrapper:IconDownload', '<WorkbenchButton><span className={ICON_TIER_CLASSES.corner}><IconDownload /></span>导出</WorkbenchButton>'],
    ['wrapper:IconDownload', '<WorkbenchIconButton label="x" icon={<div className="contents"><IconDownload /></div>} />'],
  ]
  const buttons = expected.map(([, jsx]) => jsx).join('\n')
  const overrides = component('IconX, IconPlus, IconCheck, IconDownload', `\n${buttons}\n`)
  const root = fixture({
    'src/Overrides.tsx': overrides,
    'src/Allowed.tsx': component('IconX, IconListCheck, IconChevronDown', `
      <WorkbenchButton iconTier="bar"><IconListCheck aria-hidden="true" />{n}</WorkbenchButton>
      <WorkbenchButton iconTier="bar" chevron><IconX />布局</WorkbenchButton>
      <WorkbenchIconButton label="x" iconTier="corner" icon={<IconX />} />
      <button type="button" aria-label="x"><IconChevronDown size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} /></button>
      <IconX size={24} />
      <WorkbenchButton><span className="relative"><IconX /><i className="dot" /></span></WorkbenchButton>
    `),
  })
  const found = scanButtonIconOverrides(root, ['src'])
  assert.deepEqual(Object.keys(found), ['src/Overrides.tsx'])
  const lines = overrides.split('\n')
  const actual = found['src/Overrides.tsx'].map(({ kind, icon, line }) => [`${kind}:${icon}`, lines[line - 1]])
  assert.deepEqual(actual, expected)
})

const repoRoot = path.resolve(import.meta.dirname, '..')
const baseline = JSON.parse(fs.readFileSync(path.join(repoRoot, 'scripts/icon-semantics-baseline.json'), 'utf8')).buttonIconOverrides ?? {}
const checkHost = (file, from, to) => test(`F1 按钮无覆盖、无基线豁免，退回时恰好命中一次：${file}`, () => {
  const source = fs.readFileSync(path.join(repoRoot, file), 'utf8')
  const scan = (text) => scanButtonIconOverrides(fixture({ [file]: text }), ['src'])
  assert.deepEqual(scan(source), {})
  assert.equal(baseline[file], undefined, '现役按钮不能进存量基线')
  assert.ok(source.includes(from), `找不到变异锚点 ${from}`)
  assert.equal(Object.values(scan(source.replace(from, to))).flat().length, 1, '退回后应只报一处')
})

checkHost('src/ui/app-shell/shell/ShellExportButton.tsx', '<IconDownload />', '<IconDownload size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} />')
checkHost('src/workbench/taskCenter/TaskCenterButton.tsx', '<IconListCheck aria-hidden="true" />', '<IconListCheck size={18} stroke={1.8} aria-hidden="true" />')
checkHost('src/workbench/preview/EditingLayoutMenu.tsx', '<IconLayoutDashboard />', '<span className="[&>svg]:size-[18px]"><IconLayoutDashboard /></span>')
checkHost('src/workbench/generationCanvas/nodes/NodeGenerationComposer.tsx', 'icon={<IconRefresh />}', 'icon={<IconRefresh size={14} stroke={2} />}')
checkHost('src/workbench/generationCanvas/nodes/NodeVideoControls.tsx', '<IconCamera />', '<IconCamera size={16} />')
