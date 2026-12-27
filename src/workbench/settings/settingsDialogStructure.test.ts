import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { NomiSegmented } from '../../design'
import { zhCN } from '../../i18n/resources'

// Structural assertions inspect code, not examples of the old implementation in comments.
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
}
const readCode = (file: string): string => stripComments(fs.readFileSync(file, 'utf8'))
const settingsSource = readCode(path.join(process.cwd(), 'src/workbench/settings/SettingsDialog.tsx'))
const projectLocationSource = readCode(path.join(process.cwd(), 'src/workbench/settings/ProjectLocationSection.tsx'))
const aiModelsSource = readCode(path.join(process.cwd(), 'src/workbench/settings/AiModelsSection.tsx'))
const taskCenterSource = readCode(path.join(process.cwd(), 'src/workbench/taskCenter/TaskCenterPanel.tsx'))
const studioSource = readCode(path.join(process.cwd(), 'src/workbench/NomiStudioApp.tsx'))
const controllerSource = readCode(path.join(process.cwd(), 'src/workbench/settings/useSettingsDialogController.ts'))
const aboutSource = readCode(path.join(process.cwd(), 'src/workbench/settings/AboutSection.tsx'))
const settingsDirectory = path.join(process.cwd(), 'src/workbench/settings')

// 这张表锁的是「别无意间改动了这几块」。**有意的、已拍板的改动就该更新基线**，
// 并在下面补一条正向断言说明改了什么——只挪哈希不加断言，等于把锁降级成橡皮图章。
// 2026-08-21：AiModelsSection 增加上传边界说明（KIE 视频优先、公共托管先提醒），故更新其哈希。
// 2026-08-25：同一块从「推销 KIE」改成「逐媒体类型说出当前真实通道 + 配置直达」，再次更新哈希；
//             对应正向断言见下面 reports the live upload channel per media kind 那条。
// 2026-08-26：CanvasGestureSection 仅将 import 改为共享 utils 模块；下方锁定设置与两个画布同源。
// 2026-08-31：上传通道可见性同步覆盖 Nomi relay 的 public-provider 标记，更新 AiModelsSection 基线；
//             对应正向断言仍锁定实际渲染条件，避免只挪哈希掩盖配置入口变化。
// 2026-09-01：AboutSection 增加反馈与分享入口，更新其基线；对应正向断言见 AboutSection 自身的
//             dispatch 逻辑，避免把用户已拍板的入口误报为意外漂移。
// 2026-09-01（二）：反馈与分享改为**内嵌在设置弹窗内**（原 dispatch+关设置 会冒成独立浮层，
//             用户反馈「点开变成独立框」）。AboutSection 现在切内嵌视图并渲染 FeedbackShareContent，
//             故再次更新其基线；对应正向断言见下方 embeds feedback and sharing inside the About section。
// 2026-09-02：这一屏的供应商名与模型名此前直连 provider.name / model.labelZh，英文界面上照原样
//             显示中文（实测 34 处，连词典里已有译文的「本地 ComfyUI」「可灵 3.0」也是中文——
//             说明缺的不是词条而是这条路没过翻译边界）。三处渲染点接上 translateModelDisplayText，
//             故更新 AiModelsSection 基线；对应正向断言见下方 translates vendor and model display
//             names through the model-display boundary。
// 2026-09-06：「优先供应商」排序区归位到本 tab（设计系统 §1.7.2：接入决定「有没有」归「模型」，
//             「已接好的几家里默认走哪家」是策略，和紧邻的「新建卡片默认模型」同族）。原实现挂在
//             「模型」tab 的 ModelSettingsHome 里，那是第二个「默认用什么」的家。故更新
//             AiModelsSection 基线；对应正向断言见下方 hosts the vendor preference order。
// 2026-09-08：动效 token 拆包——`--nomi-transition-fast` 把「140ms + 缓动」打包成一个值，
//             而 `transition-duration` 只吃时长，整条声明非法被丢弃、计算值是 `0s`（全 App 77 处
//             写了过渡却完全没有过渡）。拆成 `--nomi-duration-fast` + `--nomi-ease-fast` 后，
//             本文件那颗手势选项钮的 className 从旧的打包写法（`duration-[…]` 里塞整个
//             `--nomi-transition-fast`）改成 `duration-nomi-fast ease-nomi-fast`，故更新其基线。
//             **这次只有这一行变**，
//             对应正向断言见下方 uses the split motion tokens on the gesture options——锁住它不许
//             退回打包写法（退回=按钮 hover 又变回硬切，而所有快照仍然全绿）。
// 2026-09-11：「模型框里显示哪些、排在哪」区块挂进本 tab，紧贴「默认走哪家」下面（用户当天拍板的
//             两张表：上面那张管每行高亮哪个供应商标签，下面这张管有哪几行、什么顺序）。故更新
//             AiModelsSection 基线；对应正向断言见下方 hosts the model box order right below the
//             vendor preference——锁住两块必须同屏相邻（分开放 = 用户要去两个地方找同一件事）。
// 2026-09-10 DC24: remove repeated teaching; retain actionable upload/privacy and gesture details.
// Positive cross-surface coverage: quietDefaults.test.ts.
const APPROVED_NON_MODEL_SECTION_SHA256 = {
  // 2026-09-04：检查反馈 tone 改为从公共 toast 函数参数推导，避免重复词表 owner。
  // 2026-09-09：目录操作错误回现有status；保留共享tone类型，正向回归见下方local feedback。
  // 2026-10-29（「项目在哪」收敛单，用户批准的不变量 ④：每个入口拒绝 Nomi 自己的目录）：错误映射表加
  //             inside-app / missing 两类，仍走原有的状态行；布局与其它文案一个字没动。
  //             正向断言见下方 maps the app-owned and missing location errors to their own copy。
  // 2026-11-01（「项目在哪」收敛单第二轮，协调会话批准）：底部那行反馈在出错时改用危险色（被拒的位置原来和"检查通过"
  //             同一档灰字，读起来像没事）；其余状态仍是原来的灰。只改这一行的类名并引入 `cn`，布局与文案一个字没动。
  //             正向断言见下方 paints a rejected location line in the danger colour。
  // 2026-12-08（Settings Bar Option C）：分区导航与紧凑账户卡 + 27 条普查硬伤收敛 + Slice 4 双开关预留槽 + Bug 2 客户端预选 + 统一 4px/DesignButton/SettingsRow。
  // 2026-12-13（Arch Wave W0-A）：AiModelsSection 迁至单一目录 store `useCatalogStoreState()`（删直接 IPC 与空 catch，失败保留 stale），零界面布局变动；正向断言见 keeps the last catalog when a read fails。
  // 2026-12-27（用户定的通用规则：一排按钮里往前走的那颗在最右）：本节那排按钮换成设计系统的 DecisionBar，只动次序和靠右，文案与禁用条件没变。
  'ProjectLocationSection.tsx': '6b92d361c7780f438606ce739e9dd1e0705d92c0a710391ebbd13bb9427df90c',
  // 2026-12-13（Meta-Rules Wave A + Arch Wave W0-A）：AiModelsSection 迁至单一目录 store `useCatalogStoreState()`（来自 `config/useModelOptions`，删直接 IPC 与空 catch，失败保留 stale），初始化异常走 logRendererWarn('ai-models-settings-init-failed')，布局与文案未变；正向断言见下方 keeps the last catalog when a read fails。
  // #2118 方案 A：管理入口复用整理子页，普通 AI 页签仍从首页打开。见 modelMenuActions.dom.test.tsx。
  // AI 子页跟随设置导航。重选返回与深链回归见 SettingsDestinations.test.tsx。
  // 2026-12-27（用户定的通用规则：一排按钮里往前走的那颗在最右）：本节那排按钮换成设计系统的 DecisionBar，只动次序和靠右，文案与禁用条件没变。
  'AiModelsSection.tsx': '0c8910df8023042813278ddd1a3a3dc7c96d8c8408a4f713ec3c2c514061d75b',
  'AutomationPermissionsSection.tsx': '858e1b9687dc08f83347d1af71dfa1a6aad8f559d8d23859d095087f6320d0fd',
  'CanvasGestureSection.tsx': '96b34892d4f6c8f5a305037eff6507cbd6a7281f97e44164493cd1413e607a4b',
  // 2026-12-21：关于可重看当前版本亮点，入口行为见 AboutSection.test.tsx；收窄冗余守卫对齐 check:controls。
  // 亮点从关于页打开，取消时仍留在关于页。Esc、遮罩、主动跳转见 WhatsNewDialog.test.tsx。
  'AboutSection.tsx': '69afb9148dd1422829f131891c95ba615b112e7962a319a0f6edaae062e44322',
} as const

describe('settings dialog structure', () => {
  // 2026-08-12 由五 tab 扩到六 tab（用户拍板）。原五 tab 拍板为什么不再成立：
  // 定它那会儿「模型」= 几个 API key，塞进「AI 与模型」够用；现在多实例 ComfyUI + 自定义工作流
  // 已长成一个要整页的子系统。而原 ai tab 里的东西服务的是 MCP 代跑护栏（trustedHosts /
  // allowedProviders / maxSpend），不是「我的模型」——名不副实正是群里「改 api url 翻半天
  // 找不到」的根因，故拆出「模型」tab 并把原 tab 改名「AI 策略」。
  it('uses the approved six-tab information architecture', () => {
    for (const id of ["'file'", "'models'", "'ai'", "'automation'", "'general'", "'about'"]) {
      expect(settingsSource).toContain(`id: ${id}`)
    }
    // 模型的家 = 直接渲染既有 OnboardingDrawer，不为设置另写一份模型列表（P1 无并行实现）。
    expect(settingsSource).toContain('<OnboardingDrawer pageRequest={modelPageRequest}')
    expect(settingsSource).toContain('<AiModelsSection')
    expect(settingsSource).toContain('<AutomationPermissionsSection')
    expect(settingsSource).toContain('sm:flex-row')
    expect(settingsSource).toContain('overflow-x-auto')
    expect(settingsSource).toContain('data-settings-tab-id={id}')
    expect(settingsSource).toContain('active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2')
    // 2026-09-14：「默认模型策略」白名单整栏已删（审计 §⑥ 4/7），深链 section 'production-policy' 随之消失。
    expect(settingsSource).not.toContain("'production-policy'")
    expect(aiModelsSource).not.toContain('data-settings-field="hard-budget"')
    expect(aiModelsSource).not.toContain('data-settings-field="production-provider"')
    expect(aiModelsSource).not.toContain('settings.ai.policy.')
  })

  it('keeps notification policy in settings instead of duplicating it in task center', () => {
    expect(taskCenterSource).not.toContain('PrefToggle')
    expect(taskCenterSource).not.toContain('writeTaskCenterPrefs')
    expect(settingsSource).toContain('automationPolicy')
  })

  it('places sound preferences next to telemetry without a second sound control in automation', () => {
    const automation = readCode(path.join(settingsDirectory, 'AutomationPermissionsSection.tsx'))
    expect(automation).not.toContain('notificationSound')
    expect(automation).toContain('settings.systemNotifications')
    expect(settingsSource).toContain('<AttentionSoundSection />')
    expect(settingsSource.indexOf('<AttentionSoundSection />')).toBeLessThan(settingsSource.indexOf('<TelemetrySection />'))
  })

  it('keeps cross-device folder setup inside File & saving', () => {
    expect(settingsSource).toContain('<ProjectLocationSection />')
    expect(projectLocationSource).toContain('data-settings-project-sync')
    expect(projectLocationSource).toContain("settings.file.projectLocationConfigured")
    expect(projectLocationSource).toContain("settings.file.projectLocationCheck")
    expect(projectLocationSource).toContain("settings.file.projectLocationSyncTitle")
    expect(projectLocationSource).toContain("settings.file.projectLocationSyncSteps")
    expect(projectLocationSource).toContain('aria-expanded={showSyncSteps}')
    expect(projectLocationSource).toContain('data-project-location-check-feedback')
    expect(projectLocationSource).toContain('data-feedback-tone')
    expect(projectLocationSource).toContain("import type { ToastType } from '../../ui/toast'")
    expect(projectLocationSource).toContain('tone: ToastType')
    expect(projectLocationSource).toContain('role="status"')
    expect(projectLocationSource).toContain('aria-live="polite"')
    expect(projectLocationSource).toContain('https://www.verysync.com/')
    expect(projectLocationSource).toContain('https://www.jianguoyun.com/s/downloads')
    expect(settingsSource).not.toContain('settings.file.autoSave')
  })

  // 2026-10-29：位置落在 Nomi 自己的目录里（升级 / 卸载会清掉）、位置不存在（检查与「打开位置」不再替用户建）
  // 各有一句说清为什么、去哪改的话；退回通用的「未知错误」不会让任何快照变红。
  it('maps the app-owned and missing location errors to their own copy', () => {
    expect(projectLocationSource).toContain("'inside-app': 'settings.file.projectLocationErrorInsideApp'")
    expect(projectLocationSource).toContain("missing: 'settings.file.projectLocationErrorMissing'")
  })

  // 2026-11-01：被拒的位置那一行要读起来是"出事了"——危险色只给 tone === 'error'，其余（空闲 / 检查中 / 通过）仍是原来的灰。
  // 退回成一种固定的灰不会让任何快照变红，所以锁住这条表达式本身。
  it('paints a rejected location line in the danger ink colour', () => {
    expect(projectLocationSource).toContain("import { cn } from '../../utils/cn'")
    expect(projectLocationSource).toContain(
      "className={cn('mt-2 text-caption', checkFeedback?.tone === 'error' ? 'text-workbench-danger-ink' : 'text-nomi-ink-60')}",
    )
  })

  it('keeps directory failures in the visible status beside retry controls', () => {
    expect(projectLocationSource).not.toMatch(/\b(?:toast|showInfoToast|alertDialog)\(/)
    expect(projectLocationSource).toContain("setCheckFeedback({ tone: 'error', messageKey: ERROR_KEY[result.error] })")
    expect(projectLocationSource).toContain("setCheckFeedback({ tone: 'error', messageKey: 'settings.file.projectLocationErrorUnknown' })")
    expect(projectLocationSource).toContain('setCheckFeedback(null)')
    expect(projectLocationSource).toContain('t(checkFeedback.messageKey)')
    expect(projectLocationSource).toContain('void checkDirectory()')
    for (const action of ['pick', 'reveal', 'reset']) expect(projectLocationSource).toContain(`void run(api.${action})`)
    expect(projectLocationSource).toContain('primaryDisabled={unavailable || managed}')
    expect(projectLocationSource).toContain('if (!result.canceled) setLocation(result.location)')
  })

  it('keeps each of the five non-model sections in its own settings tab', () => {
    const sections = {
      file: 'ProjectLocationSection', ai: 'AiModelsSection', automation: 'AutomationPermissionsSection',
      general: 'CanvasGestureSection', about: 'AboutSection',
    }
    for (const [tab, section] of Object.entries(sections)) {
      const start = settingsSource.indexOf(`tab === '${tab}' ? (`)
      expect(start, tab).toBeGreaterThan(-1)
      const next = settingsSource.indexOf(") : tab === '", start + 1)
      const content = settingsSource.slice(start, next === -1 ? undefined : next)
      expect(content, `${section} belongs to ${tab}`).toContain(`<${section}`)
      expect(settingsSource.match(new RegExp(`<${section}\\b`, 'g')), section).toHaveLength(1)
    }
  })

  it('keeps model management in one settings host', () => {
    expect(studioSource).not.toContain('OnboardingFloatingPanel')
    expect(studioSource).not.toContain('modelCatalogOpened')
    expect(controllerSource).toContain("window.addEventListener('nomi-open-model-catalog'")
    expect(controllerSource).toContain("openSettings({ tab: 'models' })")
    expect(settingsSource).toContain('initialModelPageRequest')
    expect(aiModelsSource).not.toContain('onOpenModelCatalog')

  })

  // 2026-09-01：反馈与分享从「dispatch 全局事件 + 关设置 → 冒出独立浮层」改为**内嵌在设置弹窗内**
  // （获批样张 docs/design/mockups/2026-09-01-feedback-share-center*.png 画的就是它长在设置右栏里）。
  // 旧形态为什么是 bug：用户反馈「点开变成独立框，不在设置页面里」——那正是 dispatch+onClose 的产物。
  // 现在 About 区块在 about↔feedback 之间切视图、直接渲染 FeedbackShareContent，不再关设置、不再 dispatch。
  it('embeds feedback and sharing inside the About section with a single shared header', () => {
    expect(aboutSource).toContain("t('about.feedbackShare')")
    // 入口切内嵌视图，不再 dispatch 全局事件、不再关掉设置弹窗，且只渲染一个 SettingsPageHeader 返回钮（无双返回头）。
    expect(aboutSource).toContain("setView('feedback')")
    expect(aboutSource).toContain('<FeedbackShareContent')
    expect(aboutSource).toContain('onBackToAbout={() => setView(\'about\')}')
    expect(aboutSource).toContain('hideHeader')
    expect(aboutSource).not.toContain("window.dispatchEvent(new CustomEvent('nomi-open-feedback-share'))")
  })

  it('keeps the sidebar inside the shared fixed 800x600 height owner for every settings tab (Option C)', () => {
    expect(settingsSource).toContain('data-settings-dialog')
    expect(settingsSource).toContain("aria-current={active ? 'page' : undefined}")
    expect(settingsSource).toContain('<DesignModal')
    expect(settingsSource).not.toContain('<Portal>')
    expect(settingsSource).toContain('size={800}')
    expect(settingsSource).toContain('data-settings-frame="fixed"')
    expect(settingsSource).toContain('h-[600px] max-h-full')
    expect(settingsSource).toContain('w-full')
    expect(settingsSource).not.toContain('!max-w-none')
    expect(settingsSource).toContain('sm:w-[188px]')
    expect(settingsSource).not.toContain('min-h-[360px]')
    expect(settingsSource).not.toContain('max-h-[560px]')
    expect(settingsSource).not.toContain('yOffset')
  })

  it('groups the 6 tabs in Option C partitioned order: preferences (general, ai, file), connections (models, automation), application (about)', () => {
    const order = ["'general'", "'ai'", "'file'", "'models'", "'automation'", "'about'"]
    const positions = order.map((id) => settingsSource.indexOf(`id: ${id}`))
    for (let i = 0; i < positions.length; i += 1) {
      expect(positions[i], order[i]).toBeGreaterThan(-1)
      if (i > 0) expect(positions[i], `${order[i]} after ${order[i - 1]}`).toBeGreaterThan(positions[i - 1])
    }
    expect(settingsSource).toContain('NAV_GROUPS')
    expect(settingsSource).toContain("settings.navGroups.preferences")
    expect(settingsSource).toContain("settings.navGroups.connections")
    expect(settingsSource).toContain("settings.navGroups.application")
  })

  it('restores text category in ModelBoxOrderSection, keeps default models to two rows, and Tier A official brand logos', () => {
    const modelBoxSource = readCode(path.join(settingsDirectory, 'ModelBoxOrderSection.tsx'))
    const defaultModelsSource = readCode(path.join(settingsDirectory, 'DefaultGenerationModelsSection.tsx'))
    const automationSource = readCode(path.join(settingsDirectory, 'AutomationPermissionsSection.tsx'))
    expect(modelBoxSource).toContain("value: 'text'")
    expect(modelBoxSource).toContain('ModelBoxOrderSubpage')
    expect(modelBoxSource).not.toContain('<details')
    // 2026-12-05 用户拍板「删掉，回到两行」：按场景细分没有读者，选了不生效。
    expect(defaultModelsSource).not.toContain('by-scene')
    expect(defaultModelsSource).not.toContain('GENERATION_DEFAULT_TASK_KINDS')
    expect(automationSource).toContain('AssistantBrandLogo')
    expect(automationSource).toContain('getAssistantBrandIcon')
    expect(automationSource).not.toContain('IconRobot')
  })

  it('keeps unified fixed-header + scrollable-body layout across settings tabs', () => {
    expect(settingsSource).toContain('data-settings-content')
    expect(settingsSource).toContain('data-settings-model-workspace')
    expect(settingsSource).toContain('flex h-full min-h-0 flex-col overflow-hidden')
    expect(settingsSource).not.toContain('data-settings-page-grid')
    expect(settingsSource).not.toContain('SETTINGS_TWO_COLUMN_GRID_CLASS')
    expect(settingsSource).not.toContain('min-[972px]')
    expect(fs.existsSync(path.join(settingsDirectory, 'settingsLayout.tsx'))).toBe(false)
  })

  // 「新建卡片默认模型」挂在 AI 策略页顶部；2026-09-14 起同屏不再有第二个「默认模型」块（白名单栏已删）。
  it('mounts the new-card default model picker at the top of the AI policy tab', () => {
    expect(aiModelsSource).toContain('<DefaultGenerationModelsSection')
    expect(aiModelsSource).not.toContain('data-settings-section="production-policy"')
  })

  // 2026-08-25 用户拍板：这块从「推销 KIE」改成「说出现在实际走哪条通道」。
  // 旧形态（标题「视频参考上传：推荐 KIE（免费）」）为什么不再成立：它只是一句推荐，
  // 用户看完仍答不出「我配了没有 / 我的素材现在往哪传」——本次改动的起因就是用户据此
  // 误判成「Nomi 根本没接 KIE 上传」，而代码里早接好了，缺的只是他的 key 和这块可见性。
  it('reports the live upload channel per media kind instead of just recommending KIE', () => {
    expect(aiModelsSource).toContain('data-settings-upload-guidance')
    expect(aiModelsSource).toContain('data-upload-channel={item.kind}')
    expect(aiModelsSource).toContain("settings.ai.upload.channel.title")
    expect(aiModelsSource).not.toContain("settings.ai.upload.channel.configure")
    expect(aiModelsSource).toContain("settings.ai.upload.anonymousPrompt")
    // 现状必须来自 main 的真解析器；渲染层一旦自己排优先级，这张卡迟早开始说谎。
    expect(aiModelsSource).toContain('assetTransport?.describeChannels()')
    // 公开可访问的通道必须走警示样式，不能和私有链接长一样。
    expect(aiModelsSource).toContain(
      "channel.visibility === 'public-anonymous' || channel.visibility === 'public-provider'",
    )
    expect(aiModelsSource).not.toContain('settings.ai.upload.kieTitle')
  })

  // 2026-09-02：这一屏两份清单（允许的供应商 / 允许的模型）显示的是 catalog 里的原始展示名，
  // 那些中文是**刻意稳定的档案键**（老项目和 catalog 行持久化了它们），所以必须在渲染点过
  // translateModelDisplayText 才能变成英文。锁住这三处，是因为「忘了过边界」不会让任何测试变红——
  // 词典再全也没用，界面照样是中文（2026-09-02 走查在这屏抓到 34 处）。
  it('translates vendor and model display names through the model-display boundary', () => {
    expect(aiModelsSource).toContain("import { translateModelDisplayText } from '../../i18n/modelDisplayText'")
    // 2026-09-14 起这一屏只剩「优先供应商」排序条目仍渲染供应商名（勾选行随白名单栏一起删了），它必须过边界。
    expect(aiModelsSource).toContain('name: translateModelDisplayText(provider.name)')
    // 不许再出现直连原始字段的裸渲染。
    expect(aiModelsSource).not.toContain('<span className="truncate">{provider.name}</span>')
    expect(aiModelsSource).not.toContain('name: provider.name')
  })

  // 2026-09-06：「同一个模型好几家都能跑时默认走哪家」是**策略**（设计系统 §1.7.2 的分界线：
  // 接入决定「有没有」→「模型」tab，策略决定「怎么用」→ 本 tab），和紧邻的「新建卡片默认模型」
  // 同族。锁住它住在这里，是因为「搬回模型 tab」不会让任何测试变红，却会重新造出第二个
  // 「默认用什么」的家（§1.5.2 一功能一个家）。
  it('hosts the vendor preference order next to the default-model policy', () => {
    expect(aiModelsSource).toContain("import { VendorPreferenceOrderSection } from './VendorPreferenceOrderSection'")
    expect(aiModelsSource).toContain('<VendorPreferenceOrderSection entries={configuredVendorEntries} />')
    // 只列真的调得动的家：排一个 needs-key / disabled 的家，排了也走不了。
    expect(aiModelsSource).toContain("provider.state !== 'needs-key' && provider.state !== 'disabled'")
    const modelHome = readCode(path.join(process.cwd(), 'src/ui/onboarding/ModelSettingsHome.tsx'))
    expect(modelHome, '优先供应商不该在「模型」tab 再有一个家').not.toContain('VendorPreference')
  })

  // 2026-09-11：「模型框里显示哪些、排在哪」必须和「默认走哪家」同屏相邻。
  // 用户心里这两块是同一件事（「模型框里我看到什么」）：一块定每行高亮哪个供应商标签，
  // 一块定有哪几行、什么顺序。把它挪去别的 tab 不会让任何快照变红，却会让用户去两个地方
  // 找同一件事（§1.5.2 一功能一个家）。
  it('hosts the model box order right below the vendor preference', () => {
    expect(aiModelsSource).toContain("import { ModelBoxOrderSection, ModelBoxOrderSubpage } from './ModelBoxOrderSection'")
    expect(aiModelsSource).toContain('<ModelBoxOrderSection onOpenSubpage=')
    const vendorAt = aiModelsSource.indexOf('<VendorPreferenceOrderSection')
    const modelBoxAt = aiModelsSource.indexOf('<ModelBoxOrderSection')
    expect(vendorAt, '「默认走哪家」必须在前（每行标签的顺序是它定的）').toBeGreaterThan(-1)
    expect(modelBoxAt, '「显示哪些、排在哪」紧跟其后').toBeGreaterThan(vendorAt)
    const modelHome = readCode(path.join(process.cwd(), 'src/ui/onboarding/ModelSettingsHome.tsx'))
    expect(modelHome, '模型框整理不该在「模型」tab 再有一个家').not.toContain('ModelBoxOrder')
  })

  // 2026-09-08：哈希只证明「变了/没变」，证不了「变成对的」。这条锁住动效 token 的拆包形态：
  // 旧的打包写法（把 140ms 与缓动塞进 `--nomi-transition-fast` 一个值再喂给 duration）
  // 计算值是 0s（非法声明被丢弃），
  // 退回它不会让任何快照变红，但按钮会重新变成硬切。
  it('uses the split motion tokens on the gesture options via NomiSegmented', () => {
    const gestureSource = fs.readFileSync(path.join(settingsDirectory, 'CanvasGestureSection.tsx'), 'utf8')
    const segmentedSource = fs.readFileSync(path.join(process.cwd(), 'src/design/NomiSegmented.tsx'), 'utf8')
    expect(gestureSource).toContain('<NomiSegmented')
    expect(segmentedSource).toContain('duration-nomi-fast ease-nomi-fast')
    expect(gestureSource, '打包成一个值的旧 token 会让 transition-duration 非法、计算值 0s').not.toContain('--nomi-transition-fast')
  })

  /**
   * 哈希只证明「变了」，证不了「变成对的」。这一条钉住 2026-09-21 那次改动的**语义**：
   * 读目录失败时**不许**把已经在屏上的供应商/模型清成空。
   * 退回 `setProviders([])` / `setModels([])` 不会让任何快照变红，但用户会再一次看到空白页
   * 并得出「我的配置没了」这个错误结论。
   */
  it('keeps the last catalog when a read fails', () => {
    expect(aiModelsSource, '读失败不许清空供应商').not.toContain('setProviders([])')
    expect(aiModelsSource, '读失败不许清空模型').not.toContain('setModels([])')
    expect(aiModelsSource, '必须经单一目录 store 订阅').toContain('useCatalogStoreState()')
    expect(aiModelsSource, '失败/加载态保留上一次有效目录快照').toContain('catalogState.stale')
    expect(aiModelsSource, '初始化读取异常记告警而不静默吞错').toContain("logRendererWarn('ai-models-settings-init-failed'")
  })

  // 2026-10-09（#1135 更新提醒）：About 里原来自带一整套下载 / 重启 / 重试 / 发版说明 UI（与更新弹窗各说各话），
  // 改为只报一句状态 + 「查看」，下载 / 重启 / 去官网 / 重试的唯一入口是共享的 UpdateDialog。
  // （基线哈希已于 2026-10-09 经协调会话批准更新，见上方 APPROVED_NON_MODEL_SECTION_SHA256 的注释。）
  it('hands every update action in the About section over to the shared update dialog', () => {
    expect(aboutSource).toContain('updater.openDialog()')
    expect(aboutSource).toContain('updater.retry')
    for (const removed of ['updater.download', 'updater.install', 'updater.openDownload', 'updater.notes']) {
      expect(aboutSource, removed).not.toContain(removed)
    }
  })

  it('drops splash replay from About per Q18', () => {
    expect(aboutSource).not.toContain('onReplaySplash')
    expect(aboutSource).not.toContain('replaySplash')
    expect(settingsSource).not.toContain('onReplaySplash')
  })

  it('imports AutomationPolicySettings from the neutral shared contracts layer', () => {
    const automation = readCode(path.join(settingsDirectory, 'AutomationPermissionsSection.tsx'))
    for (const [label, source] of [
      ['AiModelsSection.tsx', aiModelsSource],
      ['AutomationPermissionsSection.tsx', automation],
    ] as const) {
      expect(source, label).toContain("import type { AutomationPolicySettings } from '../../../electron/shared/contracts/automationPolicyContract'")
      expect(source, label).not.toContain('electron/settings/automationPolicyContract')
    }
  })

  it('keeps all five non-model sections at their explicitly approved content baseline', () => {
    for (const [fileName, expectedHash] of Object.entries(APPROVED_NON_MODEL_SECTION_SHA256)) {
      const source = fs.readFileSync(path.join(settingsDirectory, fileName), 'utf8').replaceAll('\r\n', '\n')
      expect(createHash('sha256').update(source).digest('hex'), fileName).toBe(expectedHash)
    }
  })

  it('keeps the general tab compact with Option C unified rows and folded disabled hotkey pills', () => {
    const gesture = readCode(path.join(settingsDirectory, 'CanvasGestureSection.tsx'))
    const hotkey = readCode(path.join(settingsDirectory, 'ScreenshotHotkeySection.tsx'))
    const sound = readCode(path.join(settingsDirectory, 'AttentionSoundSection.tsx'))
    const telemetry = readCode(path.join(settingsDirectory, 'TelemetrySection.tsx'))
    const diagnostics = readCode(path.join(settingsDirectory, 'DiagnosticsBundleSection.tsx'))
    expect(settingsSource).toContain('data-board="u3.settings.general-compact"')
    expect(gesture).toContain('<SettingsRow')
    expect(hotkey).toContain('{enabled ? (')
    expect(sound).toContain('flex min-w-0 flex-wrap items-center gap-x-4')
    expect(telemetry).toContain('data-telemetry-slot="basic"')
    expect(telemetry).toContain('data-telemetry-slot="conversation"')
    expect(telemetry).toContain('data-telemetry-disclosures-slot="ready"')
    expect(telemetry).not.toContain('data-telemetry-disclosures-slot="reserved"')
    expect(telemetry).not.toContain('<input')
    expect(telemetry).toContain('settings.general.telemetry.listSummary')
    expect(diagnostics).toContain('settings.general.diagnostics.detailSummary')
  })

  it('fixes Bug 2 (MCP client pre-selection), UX-A9 (Bearer strip), and UX-A10 (onboarding label unification)', () => {
    const automation = readCode(path.join(settingsDirectory, 'AutomationPermissionsSection.tsx'))
    const apimartVerify = readCode(path.join(process.cwd(), 'src/ui/onboarding/useApimartVerification.ts'))
    expect(automation).toContain('openMcpManage(key)')
    expect(automation).toContain('initialClient={selectedClient}')
    expect(apimartVerify).toContain('.replace(/^Bearer\\s+/i')
  })

  it('shares one gesture preference between settings and both canvases', () => {
    const sharedModule = path.join(process.cwd(), 'src/utils/canvasGesturePreference.ts')
    const consumers = [
      'src/workbench/settings/CanvasGestureSection.tsx',
      'src/ui/onboarding/workflowPage/WorkflowGraphCanvas.tsx',
      'src/workbench/generationCanvas/reactFlow/GenerationCanvasReactFlowViewport.tsx',
    ]
    for (const consumer of consumers) {
      const file = path.join(process.cwd(), consumer)
      const source = readCode(file)
      const preferenceImport = source.match(/import\s*\{([^}]+)\}\s*from\s*['"]([^'"]*canvasGesturePreference)['"]/)
      expect(preferenceImport?.[1], consumer).toContain('useCanvasGestureScheme')
      expect(path.resolve(path.dirname(file), `${preferenceImport?.[2]}.ts`), consumer).toBe(sharedModule)
    }
    expect(fs.existsSync(sharedModule)).toBe(true)
    expect(fs.existsSync(path.join(process.cwd(), 'src/workbench/generationCanvas/components/canvasGesturePreference.ts'))).toBe(false)
  })

  it('lets model subpages own their header without colliding with the dialog close action', () => {
    expect(settingsSource).not.toContain("{t('settings.tab.models')}</h2>")
    expect(settingsSource).toContain('data-settings-close')
    expect(settingsSource).toContain('[&_[data-model-settings-page]>header]:pr-14')
    expect(settingsSource).toContain('[&>div:not([data-model-settings-page])>:first-child]:pr-14')
  })

  it('only delegates Escape to the model drawer when a page above home is open', () => {
    // The drill-down guard has to mean "there is a level to pop", not "the models tab is
    // rendered". Model settings home carries the same data-model-settings-page marker, so a bare
    // [data-model-settings-page] predicate makes the branch always true on that tab and Escape can
    // never close an aria-modal dialog. Keep the home exclusion attached to the guard.
    const guard = settingsSource.match(/if \(tab === 'models' && dialog\.querySelector\((.+?)\)\)/)
    expect(guard?.[1]).toContain(':not([data-model-settings-page="home"])')
    const homeSurface = fs.readFileSync(path.join(process.cwd(), 'src/ui/onboarding/ModelSettingsHome.tsx'), 'utf8')
    expect(homeSurface).toContain('data-model-settings-page="home"')
  })

  it('keeps the dialog anchors rendering the same "true" values the walks select on after the shell migration', () => {
    // 迁到共用外壳后锚点改经 frozenAnchors 给；曾误写成 ''，渲染出 data-settings-overlay=""，
    // 而 mcp-l2-journeys 等 13 份走查按 [data-settings-overlay="true"] 认设置框（CI E2E(4) 因此红）。
    expect(settingsSource).toContain("'data-settings-overlay': 'true'")
    expect(settingsSource).toContain("'data-settings-dialog': 'true'")
    expect(settingsSource).toContain("'data-settings-close': 'true'")
  })

  it('keeps the lazy model workspace mounted after its first visit', () => {
    expect(settingsSource).toContain('modelsMounted')
    expect(settingsSource).toContain("if (nextTab === 'models') setModelsMounted(true)")
    expect(settingsSource).toContain("hidden={tab !== 'models'}")
    expect(settingsSource).toContain("style={{ display: tab !== 'models' ? 'none' : undefined }}")
    expect(settingsSource).toContain('<React.Suspense')
    expect(settingsSource).toContain('<OnboardingDrawer pageRequest={modelPageRequest}')
  })

  it('wires vendor preference into DefaultGenerationModelsSection', () => {
    expect(aiModelsSource).toMatch(
      /<DefaultGenerationModelsSection[\s\S]*?orderedVendorKeys=\{orderedVendorKeys\}/,
    )
  })

  it('organizes navigation into the Option C three-group layout and preserves all deep-link destinations', () => {
    expect(settingsSource).toContain("id: 'preferences'")
    expect(settingsSource).toContain("id: 'connections'")
    expect(settingsSource).toContain("id: 'application'")
    expect(controllerSource).toContain("window.addEventListener('nomi-open-settings', handleOpenSettings)")
    expect(controllerSource).toContain("window.addEventListener('nomi-open-model-catalog', handleOpenModelCatalog)")
    for (const section of ["'automation'", "'ai-models'", "'model-box-subpage'", "'tikhub-connector'"]) {
      expect(controllerSource).toContain(`section === ${section}`)
    }
    expect(controllerSource).toContain("useState<SettingsTab>('general')")
  })

  it('uses dual DesignSwitch controls and 4-row disclosures in TelemetrySection', () => {
    const telemetrySource = readCode(path.join(settingsDirectory, 'TelemetrySection.tsx'))
    expect(telemetrySource.match(/<DesignSwitch\b/g)).toHaveLength(2)
    expect(telemetrySource).not.toMatch(/type=['"]checkbox['"]/)
    expect(telemetrySource).toContain('data-telemetry-slot="basic"')
    expect(telemetrySource).toContain('data-telemetry-slot="conversation"')
    expect(telemetrySource).toContain('data-telemetry-disclosures-slot="ready"')
    expect(telemetrySource).toContain('disabled={busy || !settings || !basicEnabled}')
    for (const key of ['neverCollectsLabel', 'benefitsLabel', 'neverDoesLabel', 'afterOffLabel']) {
      expect(telemetrySource).toContain(`settings.general.telemetry.${key}`)
    }
  })

  it('avoids raw loading spinners across settings and model onboarding sections', () => {
    const onboardingDirectory = path.join(process.cwd(), 'src/ui/onboarding')
    for (const dir of [settingsDirectory, onboardingDirectory]) {
      for (const file of fs.readdirSync(dir)) {
        if (!file.endsWith('.tsx')) continue
        const source = readCode(path.join(dir, file))
        expect(source, file).not.toContain('animate-spin')
        expect(source, file).not.toContain('IconLoader')
      }
    }
  })

  it('passes hideHeader from AboutSection when delegating feedback and sharing inline', () => {
    expect(aboutSource).toContain('hideHeader')
    expect(aboutSource).toContain('<FeedbackShareContent')
  })

  it('forwards per-option ariaLabel in NomiSegmented and keeps theme switch aria-label hints in SettingsDialog', () => {
    expect(settingsSource).toContain("ariaLabel: colorScheme === 'dark' ? t('theme.switchToLight') : undefined")
    expect(settingsSource).toContain("ariaLabel: colorScheme === 'light' ? t('theme.switchToDark') : undefined")

    const html = renderToStaticMarkup(
      React.createElement(NomiSegmented, {
        ariaLabel: 'Appearance',
        selectionRole: 'toggle',
        value: 'light',
        onChange: () => undefined,
        options: [
          { value: 'light', label: zhCN.theme.light },
          { value: 'dark', label: zhCN.theme.dark, ariaLabel: zhCN.theme.switchToDark, title: zhCN.theme.switchToDark },
          { value: 'system', label: zhCN.settings.general.appearanceSystem },
        ],
      }),
    )
    expect(html).toContain(`aria-label="${zhCN.theme.switchToDark}"`)
    expect(html).not.toContain('aria-label="undefined"')
    expect(html).toContain(`>${zhCN.theme.light}<`)
  })

  // 2026-12-13 UI-1 + UI-4 用户拍板「按照推荐全部一起落地」：
  // 消灭设置页与同族面的通栏 border-y/divide-y 硬横线汤，升级为圆角柔和色块卡 + 软细线；
  // 分镜表去双轨线、时间轴工具组去切口硬框。
  it('uses rounded tonal grouped cards with soft dividers across Settings and sibling surfaces (UI-1 + UI-4)', () => {
    const primitives = readCode(path.join(settingsDirectory, 'SettingsPrimitives.tsx'))
    expect(primitives).toContain('overflow-hidden rounded-nomi-lg border border-nomi-line-soft bg-nomi-ink-05/40 divide-y divide-nomi-line-soft')
    expect(primitives).not.toContain('border-y border-nomi-line')
    expect(primitives).not.toContain('divide-y divide-nomi-line ')

    for (const file of [
      'src/workbench/settings/AttentionSoundSection.tsx',
      'src/workbench/settings/ScreenshotHotkeySection.tsx',
      'src/workbench/settings/TelemetrySection.tsx',
      'src/ui/community/FeedbackShareContent.tsx',
      'src/workbench/onboarding/OnboardingChecklist.tsx',
      'src/ui/onboarding/AdapterTaskWorkspace.tsx',
      'src/ui/onboarding/ModelCapabilitySummary.tsx',
      'src/ui/onboarding/ModelCapabilityEditor.tsx',
      'src/ui/onboarding/ModelSettingsWorkspacePages.tsx',
      'src/ui/onboarding/ModelSettingsSecondaryPages.tsx',
    ]) {
      const code = readCode(path.join(process.cwd(), file))
      expect(code, `${file} 不应保留通栏硬横线 border-y border-nomi-line`).not.toMatch(/\bborder-y\s+border-nomi-line(?![\w-])/)
      expect(code, `${file} 不应保留重色分割线 divide-y divide-nomi-line`).not.toMatch(/\bdivide-y\s+divide-nomi-line(?![\w-])/)
    }

    const storyboardTable = readCode(path.join(process.cwd(), 'src/workbench/creation/storyboard/StoryboardShotTable.tsx'))
    expect(storyboardTable).not.toContain('divide-y divide-nomi-line-soft')
    expect(storyboardTable).toContain('rounded-nomi-lg border border-nomi-line-soft')

    const previewBar = readCode(path.join(process.cwd(), 'src/workbench/preview/PreviewControlBar.tsx'))
    expect(previewBar).not.toContain('-top-[7px]')
  })
})
