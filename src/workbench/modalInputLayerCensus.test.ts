// 模态输入层普查（2026-10-31，设计卡 docs/plan/2026-10-31-modal-input-priority.md ★9 A14）。
//
// 这一类的根：工作区的快捷键挂在 window 上，模态开着时没人告诉它们。规则现在只有一条（shortcutSurface.ts 的 workspaceInputSurfaceIsActive），
// 它能不能管住，取决于两件事有没有漏：
//   ① 每个模态的宿主都登记了（useModalInputLayer）。走 DesignModal 的白送；手写的要显式调一次。漏了 = 那个弹层开着时快捷键照样落到工作区。
//   ② 每个全局键盘、粘贴、指针监听都知道自己算什么。工作区命令必须经过边界；新加一个裸 window 监听，要先想清楚它是不是工作区命令。
// 判据按机制，不按字面：扫的是 AST（注释和字符串里提到不算），监听认得出别名（const w = window）和 Mantine 的 useWindowEvent。
// 新增的东西不进表就红；表里多出来的（文件已经不是这样了）也红，豁免不许过期还留着。
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const SRC = new URL('../', import.meta.url)

type SourceEntry = { rel: string; source: ts.SourceFile }

function productionSources(dir: URL, base: string): SourceEntry[] {
  return (fs.readdirSync(dir, { withFileTypes: true }) as fs.Dirent[]).flatMap((entry) => {
    const rel = `${base}/${entry.name}`
    if (entry.isDirectory()) return rel === 'src/devlab' ? [] : productionSources(new URL(`${entry.name}/`, dir), rel)
    if (!/\.tsx?$/.test(entry.name) || /\.(?:test|spec)\.tsx?$/.test(entry.name) || /\.d\.ts$/.test(entry.name)) return []
    const text = fs.readFileSync(new URL(entry.name, dir), 'utf8')
    return [{ rel, source: ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, entry.name.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS) }]
  })
}

const SOURCES = productionSources(SRC, 'src')

/** tests/ux/fixtures 下的夹具（走查直接渲染的页面），用来查它们有没有绕开真宿主渲染灯箱。 */
function fixtureSources(dir: URL, base: string): SourceEntry[] {
  return (fs.readdirSync(dir, { withFileTypes: true }) as fs.Dirent[]).flatMap((entry) => {
    const rel = `${base}/${entry.name}`
    if (entry.isDirectory()) return fixtureSources(new URL(`${entry.name}/`, dir), rel)
    if (!/\.tsx?$/.test(entry.name)) return []
    const text = fs.readFileSync(new URL(entry.name, dir), 'utf8')
    return [{ rel, source: ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, entry.name.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS) }]
  })
}

function visit(source: ts.SourceFile, onNode: (node: ts.Node) => void): void {
  const walk = (node: ts.Node): void => {
    onNode(node)
    ts.forEachChild(node, walk)
  }
  walk(source)
}

/** 这个文件从 owner 模块（可带别名）导入了哪些符号；只认解析得回 owner 的具名导入，同名的假货不算。 */
function namedImports(entry: SourceEntry, ownerModule: string): Map<string, string> {
  const imported = new Map<string, string>()
  for (const statement of entry.source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue
    const bindings = statement.importClause?.namedBindings
    if (!bindings || !ts.isNamedImports(bindings)) continue
    const specifier = statement.moduleSpecifier.text.replace(/\.tsx?$/, '')
    const resolved = specifier.startsWith('.') ? path.posix.normalize(path.posix.join(path.posix.dirname(entry.rel), specifier)) : specifier
    if (resolved !== ownerModule) continue
    for (const binding of bindings.elements) imported.set(binding.name.text, (binding.propertyName ?? binding.name).text)
  }
  return imported
}

/** 这个文件导入的模块（相对路径解析成仓库内路径、去掉扩展名），默认导入、具名导入都算。 */
function importedModules(entry: SourceEntry): Set<string> {
  const modules = new Set<string>()
  for (const statement of entry.source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue
    const specifier = statement.moduleSpecifier.text.replace(/\.tsx?$/, '')
    modules.add(specifier.startsWith('.') ? path.posix.normalize(path.posix.join(path.posix.dirname(entry.rel), specifier)) : specifier)
  }
  return modules
}

function callsImported(entry: SourceEntry, ownerModule: string, symbols: readonly string[]): boolean {
  const imported = namedImports(entry, ownerModule)
  let found = false
  visit(entry.source, (node) => {
    if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression)) return
    const original = imported.get(node.expression.text)
    if (original && symbols.includes(original)) found = true
  })
  return found
}

const callsLayerHook = (entry: SourceEntry): boolean => callsImported(entry, 'src/design/modalInputLayer', ['useModalInputLayer'])

// ── ① 模态的宿主 ──────────────────────────────────────────────────────────────

const MODAL_CLASS = /(?:^|\s)(?:fixed inset-0|fixed inset-x-0 bottom-0|fixed bottom-0 left-0 right-0|absolute inset-0 z-application-modal)(?:\s|$)|nomi-browser-dialog-root fixed/

/** 长得像模态的文件：JSX 上有 aria-modal、role="dialog|alertdialog"，或 className 是铺满整窗 / 整格的写法。 */
function modalShapedFiles(sources: readonly SourceEntry[]): string[] {
  const files = new Set<string>()
  for (const entry of sources) {
    visit(entry.source, (node) => {
      if (!ts.isJsxAttribute(node)) return
      const name = node.name.getText(entry.source)
      const value = node.initializer
      if (name === 'aria-modal') files.add(entry.rel)
      if (name === 'role' && value && ts.isStringLiteral(value) && /^(?:alert)?dialog$/.test(value.text)) files.add(entry.rel)
      if (name === 'className' && value) {
        const search = (inner: ts.Node): void => {
          if ((ts.isStringLiteral(inner) || ts.isNoSubstitutionTemplateLiteral(inner)) && MODAL_CLASS.test(inner.text)) files.add(entry.rel)
          ts.forEachChild(inner, search)
        }
        search(value)
      }
    })
  }
  return [...files].sort()
}

/** 登记了输入层的手写宿主。covers：window = 铺满整窗；canvas-cell = 只盖画布那一格（portal 进 .workbench-generation__canvas）。 */
const LAYER_HOSTS: Readonly<Record<string, 'window' | 'canvas-cell'>> = {
  'src/ui/browser/dialog/NomiBrowserDialogView.tsx': 'window',
  'src/ui/onboarding/workflowPage/ComfyuiWorkflowSettingsPage.tsx': 'window',
  'src/workbench/assets/AssetPreviewDialog.tsx': 'window',
  'src/workbench/generationCanvas/components/ScreenshotCropOverlay.tsx': 'canvas-cell',
  'src/workbench/generationCanvas/nodes/NodeMediaPreviewDialog.tsx': 'canvas-cell',
  'src/workbench/generationCanvas/nodes/NodeShotCutPanel.tsx': 'canvas-cell',
  'src/workbench/onboarding/JourneyTourController.tsx': 'window',
  'src/workbench/promptLibrary/PromptPreviewOverlay.tsx': 'window',
  'src/workbench/timeline/TimelineShortcutsDialog.tsx': 'window',
}

/** 长得像模态、但不登记的：每条写清为什么它开着时工作区仍然该接输入，或者为什么已经被别的层盖着。 */
const NOT_A_LAYER: Readonly<Record<string, string>> = {
  'src/ui/browser/overlay/BrowserAssetOverlayApp.tsx': '浏览器素材盒的独立透明窗口，根元素铺满自己那个窗口；那里没有工作区面，模块实例也和主窗口不是一份',
  'src/ui/browser/popover/BrowserAssetPopoverParts.tsx': '浏览器窗口里的素材盒面板，开着时用户还在网页和素材盒之间操作；外层浏览器对话框已登记',
  'src/ui/browser/popover/BrowserAssetPopoverView.tsx': '同上，素材盒主体，外层浏览器对话框已登记',
  'src/workbench/assets/AssetLibraryPanelParts.tsx': '素材库筛选 / 找参考的锚定面板，非模态，点外面就收',
  'src/workbench/generationCanvas/components/CanvasControlsHelpPopover.tsx': '画布操作说明的锚定小卡，非模态',
  'src/workbench/generationCanvas/nodes/ClipNode.tsx': '剪辑节点的浮动导出菜单，非模态，点外面就收',
  'src/workbench/generationCanvas/nodes/GridSplitPicker.tsx': '节点上的宫格拆分选择器，非模态',
  'src/workbench/generationCanvas/nodes/NodeEffectChips.tsx': '生成框里的效果小面板，非模态',
  'src/workbench/generationCanvas/nodes/NodeVideoClipPanel.tsx': '挂在节点下面的裁剪条，画布其余部分还露着，非模态',
  'src/workbench/generationCanvas/nodes/PanoramaViewer.tsx': '页格内的层，页层合同写明「不是盖住整窗的模态」（generation/pageLayer.tsx）；键盘经宿主边界',
  'src/workbench/generationCanvas/nodes/director/panels/Popover.tsx': '导演台浮层原语，非模态；导演台自己的 Esc 归属链管它',
  'src/workbench/generationCanvas/spend/AnchorCheckpointCard.tsx': '形象确认卡的放大看图，只活在 SpendConfirmDialog 里面；外层付费确认卡走 DesignModal，外壳已登记输入层',
  'src/workbench/library/ProjectSyncBadge.tsx': '项目卡上的同步状态小卡，非模态；项目库没有工作区面',
  'src/workbench/onboarding/OnboardingSpotlight.tsx': '教学聚光灯：高亮区要让用户真的操作工作区，不是模态',
  'src/workbench/taskCenter/TaskCenterPanel.tsx': '任务中心右侧面板，画布还露着还能操作，非模态',
  'src/workbench/timeline/TimelineTransitionPicker.tsx': '时间轴转场的锚定选择器，非模态',
}

describe('模态输入层普查：模态的宿主', () => {
  const shaped = modalShapedFiles(SOURCES)

  it('普查对象非空：扫得到已知的模态写法（判据不能在空集合上恒真）', () => {
    expect(shaped).toEqual(expect.arrayContaining(['src/ui/browser/dialog/NomiBrowserDialogView.tsx', 'src/workbench/assets/AssetPreviewDialog.tsx', 'src/workbench/generationCanvas/nodes/NodeMediaPreviewDialog.tsx']))
  })

  it('每个长得像模态的文件都已分类：要么登记了输入层，要么写清了为什么不算', () => {
    const classified = new Set([...Object.keys(LAYER_HOSTS), ...Object.keys(NOT_A_LAYER)])
    expect(shaped.filter((file) => !classified.has(file)),
      '新模态：调 useModalInputLayer(opened) 登记（只盖一块的传 covers），否则它开着时快捷键会落到工作区；确实不是模态的，在 NOT_A_LAYER 写清理由').toEqual([])
  })

  it('LAYER_HOSTS 里的每个文件真的调了 useModalInputLayer（只认从 design/modalInputLayer 导入的）', () => {
    const missing = Object.keys(LAYER_HOSTS).filter((file) => {
      const entry = SOURCES.find((candidate) => candidate.rel === file)
      return !entry || !callsLayerHook(entry)
    })
    expect(missing).toEqual([])
  })

  it('只盖画布格的宿主把盖住的那一格传给 covers；整窗宿主不传（或传 null 以登记 handlers）', () => {
    for (const [file, scope] of Object.entries(LAYER_HOSTS)) {
      const entry = SOURCES.find((candidate) => candidate.rel === file)
      if (!entry) continue
      const imported = namedImports(entry, 'src/design/modalInputLayer')
      visit(entry.source, (node) => {
        if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression) || imported.get(node.expression.text) !== 'useModalInputLayer') return
        const coversArg = node.arguments[1]
        const isNullish = !coversArg || coversArg.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(coversArg) && coversArg.text === 'undefined')
        if (scope === 'canvas-cell') {
          expect(node.arguments.length, `${file} 的参数个数`).toBeGreaterThanOrEqual(2)
          expect(node.arguments.length, `${file} 的参数个数`).toBeLessThanOrEqual(3)
          expect(isNullish, `${file} 必须传 covers`).toBe(false)
        } else {
          expect([1, 3], `${file} 的参数个数`).toContain(node.arguments.length)
          expect(isNullish, `${file} 的 covers 必须为 null/省略`).toBe(true)
        }
      })
    }
  })

  it('只盖画布格的层离不开真宿主：夹具渲染它，就得挂 GenerationWorkspace，不手写一份画布格', () => {
    // 格子点不点得动（inert）只由 GenerationWorkspace 读 useRegionCoveredByModalInputLayer 写（12-17 #2036）；夹具手写一个
    // .workbench-generation__canvas 再直接渲染灯箱，灯箱盖着时格子永远点得动，走查量到的是夹具，不是产品（agent-panel-mechanics 12-17 夜跑红）。
    const cellLayers = Object.entries(LAYER_HOSTS).filter(([, scope]) => scope === 'canvas-cell').map(([file]) => file.replace(/\.tsx?$/, ''))
    const fixtures = fixtureSources(new URL('../../tests/ux/fixtures/', import.meta.url), 'tests/ux/fixtures')
    expect(cellLayers.length).toBeGreaterThan(0)
    expect(fixtures.length).toBeGreaterThan(0)
    const bypassing = fixtures.filter((entry) => {
      const modules = importedModules(entry)
      return cellLayers.some((layer) => modules.has(layer)) && !modules.has('src/workbench/generation/GenerationWorkspace')
    }).map(({ rel }) => rel)
    expect(bypassing, '夹具里渲染了只盖画布格的灯箱却没挂 GenerationWorkspace：挂真宿主，删手写的画布格').toEqual([])
  })

  it('NOT_A_LAYER 没有过期：文件还长得像模态，也没有其实已经登记', () => {
    const stale = Object.keys(NOT_A_LAYER).filter((file) => {
      const entry = SOURCES.find((candidate) => candidate.rel === file)
      return !entry || !shaped.includes(file) || callsLayerHook(entry)
    })
    expect(stale).toEqual([])
    for (const reason of Object.values(NOT_A_LAYER)) expect(reason.length).toBeGreaterThanOrEqual(12)
  })

  it('Mantine Modal 只有 DesignModal 一个入口，它登记了输入层；Drawer 只有一处，且是不带遮罩的非模态', () => {
    const importers = (symbol: string): string[] => SOURCES.filter(({ source }) => source.statements.some((statement) =>
      ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier) && statement.moduleSpecifier.text === '@mantine/core'
      && statement.importClause?.namedBindings !== undefined && ts.isNamedImports(statement.importClause.namedBindings)
      && statement.importClause.namedBindings.elements.some((binding) => (binding.propertyName ?? binding.name).text === symbol))).map(({ rel }) => rel)
    expect(importers('Modal')).toEqual(['src/design/overlays.tsx'])
    const overlays = SOURCES.find(({ rel }) => rel === 'src/design/overlays.tsx')
    expect(overlays && callsImported(overlays, 'src/design/modalInputLayer', ['useModalInputLayer'])).toBe(true)
    expect(importers('Drawer')).toEqual(['src/ui/app-shell/shell/ShellRail.tsx'])
    expect(SOURCES.find(({ rel }) => rel === 'src/ui/app-shell/shell/ShellRail.tsx')?.source.getFullText()).toContain('withOverlay={false}')
  })
})

// ── ② 全局键盘、粘贴、指针监听 ──────────────────────────────────────────────────

const INPUT_EVENTS = /^(?:key(?:down|up|press)|paste|copy|cut|pointer(?:down|move|up|cancel)|mouse(?:down|move|up)|click|dblclick|contextmenu|touch(?:start|move|end)|dragstart|drop)$/
const GLOBAL_RECEIVER = /^(?:window|document|globalThis|self)$|^window\.document$|\.ownerDocument$|^windowTarget$/
const BOUNDARY_SYMBOLS = ['shortcutSurfaceMayHandle', 'workspaceInputSurfaceIsActive', 'canvasLayerMayHandleInput'] as const

/** 每个文件里挂在全局上的输入监听（不含经 canvasWindowInput / canvasDocumentInput 的：那两个本身就是边界）。 */
function globalInputListeners(sources: readonly SourceEntry[]): Record<string, string[]> {
  const found: Record<string, Set<string>> = {}
  const add = (rel: string, type: string): void => { (found[rel] ??= new Set()).add(type) }
  for (const entry of sources) {
    const aliases = new Set<string>()
    visit(entry.source, (node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && GLOBAL_RECEIVER.test(node.initializer.getText(entry.source))) aliases.add(node.name.text)
    })
    visit(entry.source, (node) => {
      if (!ts.isCallExpression(node)) return
      const callee = node.expression
      const type = node.arguments[0]
      if (ts.isIdentifier(callee) && (callee.text === 'useWindowEvent' || callee.text === 'useDocumentEvent') && type && ts.isStringLiteralLike(type) && INPUT_EVENTS.test(type.text)) add(entry.rel, type.text)
      if (ts.isIdentifier(callee) && callee.text === 'useHotkeys') add(entry.rel, 'useHotkeys')
      if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== 'addEventListener' || !type || !ts.isStringLiteralLike(type) || !INPUT_EVENTS.test(type.text)) return
      const receiver = callee.expression.getText(entry.source)
      if (GLOBAL_RECEIVER.test(receiver) || aliases.has(receiver)) add(entry.rel, type.text)
    })
  }
  return Object.fromEntries(Object.entries(found).map(([rel, types]) => [rel, [...types].sort()]))
}

type ListenerRole =
  /** 工作区命令：必须读边界（下面的测试按导入核）。 */
  | 'boundary'
  /** 属于某个模态、菜单或弹层自己：只管它自己开着时的 Esc / 点外面，不是工作区命令。 */
  | 'own-layer'
  /** 只记状态，不执行用户命令。 */
  | 'state'
  /** 窗口级命令，和工作区内容无关。 */
  | 'window-command'
  /** 浏览器子窗口或它的面板，不在工作区面上。 */
  | 'browser'

const GLOBAL_LISTENERS: Readonly<Record<string, { role: ListenerRole; why: string }>> = {
  'src/design/AnchoredPopover.tsx': { role: 'own-layer', why: '浮层自己的 Esc' },
  'src/design/modalInputLayer.ts': { role: 'own-layer', why: '模态输入层唯一的 document keydown 派发器：Escape / Arrow 只派给栈顶层' },
  'src/design/useOverlayEscape.ts': { role: 'own-layer', why: '手写弹层的 Esc 原语，有 hasOpenDialogAbove 仲裁' },
  'src/siteDemo/kit/player.tsx': { role: 'window-command', why: '官网活演示页（不是桌面应用窗口）自己的接手判定：访客任意真按键 / 真点击 = 把画布交给他，只观察不执行工作区命令；唯一拦的是焦点停在页面本身时的 Tab，让它走浏览器默认、把焦点送进演示顶栏（WCAG 2.2.2 暂停键要键盘够得着）' },
  'src/ui/app-shell/shell/ShellAgentHost.tsx': { role: 'boundary', why: 'Mod+J / Mod+\\ 是整窗命令，整窗模态开着时不响应' },
  'src/ui/app-shell/shell/ShellRail.tsx': { role: 'own-layer', why: '抽屉自己的 Esc；抽屉是非模态，上面有弹层时按 DOM 让路（含菜单和非模态对话框，比输入层宽）' },
  'src/ui/browser/dialog/NomiBrowserDialog.tsx': { role: 'browser', why: '浏览器对话框自己的键；对话框本身已登记输入层' },
  'src/ui/browser/overlay/BrowserAssetOverlayApp.tsx': { role: 'browser', why: '素材盒独立窗口' },
  'src/ui/browser/popover/NomiBrowserAssetPopover.tsx': { role: 'browser', why: '素材盒自己的 Esc' },
  'src/ui/browser/popover/useBrowserAssetActions.ts': { role: 'browser', why: '素材盒里的 Delete / Cmd+A，只在素材盒开着、有选中时生效，不碰工作区' },
  'src/ui/browser/window/useResizableFloatingWindow.ts': { role: 'browser', why: '拖动素材盒窗口边的手势' },
  'src/ui/onboarding/ApimartConnectPage.tsx': { role: 'boundary', why: '连接 APIMart 整窗平级页的 Esc 返回来处（模态覆盖时让位）' },
  'src/ui/onboarding/ModelSettingsDetailDialog.tsx': { role: 'own-layer', why: '模型详情对话框自己的 Esc' },
  'src/ui/onboarding/useModelSettingsPageFocus.ts': { role: 'state', why: '记打开页面的触发元素，用来还焦点' },
  'src/ui/onboarding/workflowPage/WorkflowNodeMenu.tsx': { role: 'own-layer', why: '菜单自己的 Esc' },
  'src/workbench/ai/ProjectAgentResidentShell.tsx': { role: 'own-layer', why: 'Agent 面板弹层点外面收起' },
  'src/workbench/assets/AssetLibraryPanel.tsx': { role: 'own-layer', why: '素材库筛选菜单自己的 Esc' },
  'src/workbench/generation/list/GenerationListView.tsx': { role: 'boundary', why: '列表详情的 Esc' },
  'src/workbench/generationCanvas/components/canvasDropActiveFlag.ts': { role: 'state', why: '记拖放进行中，不执行命令' },
  'src/workbench/generationCanvas/components/useCanvasContextNodeMenu.ts': { role: 'state', why: '指针被系统取消时清掉待开的菜单状态' },
  'src/workbench/generationCanvas/nodes/parameterPanelPlacement.ts': { role: 'boundary', why: '参数面板的外点和 Esc' },
  'src/workbench/onboarding/HandbookPanel.tsx': { role: 'own-layer', why: '手册自己的 Esc' },
  'src/workbench/onboarding/OnboardingSpotlight.tsx': { role: 'own-layer', why: '教学聚光灯自己的 Esc / 外点' },
  'src/workbench/preview/EditingLayoutMenu.tsx': { role: 'own-layer', why: '布局菜单自己的 Esc' },
  'src/workbench/project/useProjectWindowLifecycle.ts': { role: 'window-command', why: '窗口硬刷新前先存盘，和有没有弹层无关' },
  'src/workbench/settings/SettingsDialog.tsx': { role: 'own-layer', why: '设置对话框自己的 Esc' },
  'src/workbench/taskCenter/TaskCenterPanel.tsx': { role: 'own-layer', why: '任务中心自己的 Esc' },
  'src/workbench/timeline/TimelinePanel.tsx': { role: 'boundary', why: '时间轴快捷键和帮助键' },
  'src/workbench/timeline/TimelineShortcutsDialog.tsx': { role: 'own-layer', why: '帮助框自己的 ?，自己在最上面才接' },
  'src/workbench/timeline/timelineGesture.ts': { role: 'boundary', why: '片段拖动手势，面失权就打断' },
}

describe('模态输入层普查：全局键盘、粘贴、指针监听', () => {
  const listeners = globalInputListeners(SOURCES)

  it('普查对象非空，并且认得出 Mantine 的 useWindowEvent 和传进来的 window', () => {
    expect(Object.keys(listeners)).toEqual(expect.arrayContaining(['src/workbench/timeline/TimelinePanel.tsx', 'src/ui/app-shell/shell/ShellRail.tsx']))
  })

  it('每个全局输入监听都已分类；表里没有过期的', () => {
    expect(Object.keys(listeners).sort(),
      '新的全局输入监听：工作区命令请用 canvasWindowInput 或读 shortcutSurfaceMayHandle / workspaceInputSurfaceIsActive；不是工作区命令的，在 GLOBAL_LISTENERS 写清它算什么').toEqual(Object.keys(GLOBAL_LISTENERS).sort())
  })

  it('role=boundary 的文件真的读了边界（只认从 shortcutSurface / modalInputLayer 导入的）', () => {
    const bypass = Object.entries(GLOBAL_LISTENERS).filter(([, { role }]) => role === 'boundary').map(([file]) => file).filter((file) => {
      const entry = SOURCES.find((candidate) => candidate.rel === file)
      if (!entry) return true
      return !callsImported(entry, 'src/workbench/shortcutSurface', BOUNDARY_SYMBOLS) && !callsImported(entry, 'src/design/modalInputLayer', ['modalInputLayerCovers'])
    })
    expect(bypass).toEqual([])
  })

  it('经 canvasWindowInput / canvasDocumentInput 的监听只能从 shortcutSurface 拿到（同名假货不算边界）', () => {
    const fakes = SOURCES.filter((entry) => {
      if (entry.rel === 'src/workbench/shortcutSurface.ts') return false
      let declares = false
      visit(entry.source, (node) => {
        if ((ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node)) && node.name && ts.isIdentifier(node.name) && /^canvas(?:Window|Document)Input$/.test(node.name.text)) declares = true
      })
      return declares
    }).map(({ rel }) => rel)
    expect(fakes).toEqual([])
  })
})

/**
 * 「点不点得动」（inert）只写在 JSX 上，由渲染算出来（2026-12-17）。
 * 旧案：大图灯箱打开时把画布格每个孩子 `child.inert = true`、关闭时写回打开那一刻的旧值；从列表开、在画布关，
 * 写回的是「列表开着」时的 true，画布看得见、整块点不动。命令式写 inert 就是第二个写入方，和 React 渲染各写各的。
 * 判据按机制：赋值给 `.inert` / `['inert']`，或调 setAttribute / toggleAttribute / removeAttribute 改 'inert'。读它不算。
 */
function imperativeInertWrites(source: ts.SourceFile): string[] {
  const hits: string[] = []
  const isInertName = (node: ts.Expression): boolean => ts.isStringLiteralLike(node) && node.text === 'inert'
  visit(source, (node) => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const left = node.left
      if ((ts.isPropertyAccessExpression(left) && left.name.text === 'inert') || (ts.isElementAccessExpression(left) && isInertName(left.argumentExpression))) {
        hits.push(node.getText(source).slice(0, 80))
      }
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && ['setAttribute', 'toggleAttribute', 'removeAttribute'].includes(node.expression.name.text)
      && node.arguments[0] && isInertName(node.arguments[0])) {
      hits.push(node.getText(source).slice(0, 80))
    }
  })
  return hits
}

describe('模态输入层普查：inert 只由渲染写', () => {
  const parse = (text: string) => ts.createSourceFile('fixture.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)

  it('判据会红：灯箱那段命令式写法、改属性的几种写法都认得出', () => {
    expect(imperativeInertWrites(parse('for (const child of Array.from(cell.children)) { previous.set(child, child.inert); child.inert = true }'))).toHaveLength(1)
    expect(imperativeInertWrites(parse("for (const [child, inert] of previous) child.inert = inert; el['inert'] = false"))).toHaveLength(2)
    expect(imperativeInertWrites(parse("el.setAttribute('inert', ''); el.toggleAttribute('inert', on); el.removeAttribute('inert')"))).toHaveLength(3)
  })

  it('判据不误伤：JSX 上的 inert 和只读它都放行', () => {
    expect(imperativeInertWrites(parse('const a = <div inert={listOpen} />; const b = <div inert={covered} data-x />; const c = el.inert; const d = el.closest("[inert]")'))).toEqual([])
  })

  it('生产代码里没有命令式写 inert 的地方', () => {
    const writes = SOURCES.flatMap((entry) => imperativeInertWrites(entry.source).map((hit) => `${entry.rel}: ${hit}`))
    expect(writes, '谁该点不动由宿主在渲染里算（画布格见 GenerationWorkspace + useRegionCoveredByModalInputLayer），别在事件或 effect 里改 inert').toEqual([])
  })
})

// ── ③ addEventListener('keydown', ...) 只减不增门岗（2026-12-20）──────────────────

const KEYDOWN_BASELINE_URL = new URL('../../scripts/keydown-listener-baseline.json', import.meta.url)

function keydownListenerCounts(sources: readonly SourceEntry[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const entry of sources) {
    if (entry.rel === 'src/design/modalInputLayer.ts') continue
    let count = 0
    visit(entry.source, (node) => {
      if (!ts.isCallExpression(node)) return
      const callee = node.expression
      const arg0 = node.arguments[0]
      if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'addEventListener' && arg0 && ts.isStringLiteralLike(arg0) && arg0.text === 'keydown') {
        count += 1
      }
    })
    if (count > 0) counts[entry.rel] = count
  }
  return Object.fromEntries(Object.keys(counts).sort().map((key) => [key, counts[key]]))
}

function checkKeydownListenerBaseline(actual: Record<string, number>, maxPerFile: Record<string, number>): string[] {
  const errors: string[] = []
  const allFiles = [...new Set([...Object.keys(actual), ...Object.keys(maxPerFile)])].sort()
  for (const file of allFiles) {
    const now = actual[file] ?? 0
    const limit = maxPerFile[file]
    if (limit === undefined) {
      errors.push(`新增 addEventListener('keydown', ...)：${file}（${now} 处）。请改为向 src/design/modalInputLayer.ts 登记 onEscape`)
    } else if (now > limit) {
      errors.push(`addEventListener('keydown', ...) 数量增加：${file}（${limit} → ${now}）。请改为向 src/design/modalInputLayer.ts 登记 onEscape`)
    } else if (now < limit) {
      errors.push(`基线可下调：${file}（基线 ${limit}，实际 ${now}）。请同步下调 scripts/keydown-listener-baseline.json`)
    }
  }
  return errors
}

describe("模态输入层普查：addEventListener('keydown') 只减不增", () => {
  const baseline = JSON.parse(fs.readFileSync(KEYDOWN_BASELINE_URL, 'utf8')) as { maxPerFile: Record<string, number> }

  it('反例：新增一处 addEventListener(keydown) 会判红（新文件、存量文件增量、未下调基线）', () => {
    const base = { 'src/a.tsx': 1 }
    expect(checkKeydownListenerBaseline({ 'src/a.tsx': 1, 'src/new.tsx': 1 }, base)).toHaveLength(1)
    expect(checkKeydownListenerBaseline({ 'src/a.tsx': 2 }, base)).toHaveLength(1)
    expect(checkKeydownListenerBaseline({}, base)).toHaveLength(1)
    const parsed = ts.createSourceFile('src/new.tsx', "el.addEventListener('keydown', onKey)", ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    expect(checkKeydownListenerBaseline(keydownListenerCounts([{ rel: 'src/new.tsx', source: parsed }]), {})).toHaveLength(1)
  })

  it('正例：存量不变通过，modalInputLayer.ts 自身与注释/字符串除外', () => {
    const dispatcher = ts.createSourceFile('src/design/modalInputLayer.ts', "document.addEventListener('keydown', fn)", ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    const commentOnly = ts.createSourceFile('src/b.tsx', "// el.addEventListener('keydown', fn)\nconst s = \"window.addEventListener('keydown', fn)\"", ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const existing = ts.createSourceFile('src/a.tsx', "window.addEventListener('keydown', fn)", ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    expect(checkKeydownListenerBaseline(keydownListenerCounts([
      { rel: 'src/design/modalInputLayer.ts', source: dispatcher },
      { rel: 'src/b.tsx', source: commentOnly },
      { rel: 'src/a.tsx', source: existing },
    ]), { 'src/a.tsx': 1 })).toEqual([])
  })

  it('生产代码 addEventListener(keydown) 与基线严格一致（只许下调、不许新增）', () => {
    expect(checkKeydownListenerBaseline(keydownListenerCounts(SOURCES), baseline.maxPerFile)).toEqual([])
  })
})
