import brandFigureBodyUrl from './assets/brand-figure-body.webp'
import brandFigureHeadUrl from './assets/brand-figure-head.webp'
import { BRAND_PLACES } from './brandPlaces.mjs'
import { NOMI_AGENT_DOT_TONE_CLASS, nomiAgentCountText, nomiAgentPoseDotTone } from './NomiAgentSlot'
import { shouldReduceMotion } from './motion'
import React, { type JSX, type CSSProperties, type HTMLAttributes } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../utils/cn'

type NomiBrandProps = {
  markSize?: number
  wordSize?: number
  className?: string
}

type NomiLogoMarkProps = {
  size?: number
  className?: string
}

type NomiLoadingMarkProps = {
  size?: number
  className?: string
  label?: string
}

type NomiAILabelProps = {
  markSize?: number
  wordSize?: number
  className?: string
  suffix?: string
}

type NomiStepperProps = {
  value: 'creation' | 'storyboard' | 'generation' | 'preview'
  onChange: (mode: 'creation' | 'storyboard' | 'generation' | 'preview') => void
  /**
   * 每段后面那格真实进度（10-08 外壳拍板稿：「生成 5/6」「预览 0:26」）。由宿主算好的事实，不在这里猜；
   * 没有就不画（不填 0、不填占位）。
   */
  meta?: Partial<Record<'creation' | 'generation' | 'preview', string>>
  /**
   * 顶栏挤到第 ③ 步时藏起进度数字（NomiEntryTopbar 板 topbar.segment-meta）：只藏显示，悬停 title 照旧带数字。
   * 不传 = 照常画。
   */
  hideMeta?: boolean
}

type NomiWordmarkProps = {
  /** 字号 px；缺省则继承父级 font-size（如放进 h1 用 text-display）。 */
  fontSize?: number
  className?: string
} & HTMLAttributes<HTMLSpanElement>

/**
 * Nomi 文字标志「No·m·i」的**唯一真相源**（P1）：中间的 m 永远 accent 色、Fraunces 字体。
 * No/i 颜色由 className/父级控制（品牌处 text-nomi-ink、消息标签处可灰）；m 的 accent 是品牌不变量。
 * 任何要显示「Nomi」字标的地方都用它，别再手写 `No<span>m</span>i`。
 */
export function NomiWordmark({ fontSize, className, ...rest }: NomiWordmarkProps): JSX.Element {
  const { t } = useTranslation()
  return (
    <span
      className={cn('nomi-wordmark', 'font-nomi-display font-normal tracking-[-0.02em] leading-none', className)}
      style={fontSize ? { fontSize } : undefined}
      {...rest}
    >
      {t('brand.wordStart')}
      <span className={cn('nomi-wordmark__accent', 'text-nomi-accent')}>{t('brand.wordAccent')}</span>
      {t('brand.wordEnd')}
    </span>
  )
}

/**
 * 品牌标记的**唯一几何真相源**(P1):圆角方底 + 双竖 + 斜杠,viewBox 恒 28×28。
 *
 * 圆角 rx **恒为 7**(= 边长 25%),与 public/nomi-logo.svg、build/icon.png 同一形状。
 * **千万别按渲染尺寸再算一次 rx**:rx 是 viewBox 单位,缩放本来就由 viewBox 负责,
 * 乘 markSize 等于双重缩放——markSize≥56 时 rx 超过半边长(14),被 SVG 截断成**正圆**。
 * 2026-09-02 实测:开屏标版 markSize=75 → rx=19 → 屏幕上是个圆,而 README/系统图标是圆角方。
 * 两个组件共用这一份,就是为了这个 bug 不会再从另一个调用方回来。
 */
const NOMI_MARK_VIEWBOX = '0 0 28 28'

function NomiMarkShapes(): JSX.Element {
  return (
    <>
      <rect width="28" height="28" rx="7" fill="var(--nomi-logo-ground)" />
      <rect x="5.5" y="5.5" width="4" height="17" rx="1.2" fill="white" />
      <rect x="18.5" y="5.5" width="4" height="17" rx="1.2" fill="white" />
      <polygon points="9.5,5.5 13.5,5.5 18.5,22.5 14.5,22.5" fill="white" />
    </>
  )
}

export function NomiBrand({ markSize = 26, wordSize = 17, className }: NomiBrandProps): JSX.Element {
  const { t } = useTranslation()

  return (
    <div
      className={cn('nomi-brand', 'inline-flex items-center gap-2 shrink-0', className)}
      aria-label={t('brand.name')}
    >
      <svg width={markSize} height={markSize} viewBox={NOMI_MARK_VIEWBOX} fill="none" aria-hidden="true" className="shrink-0">
        <NomiMarkShapes />
      </svg>
      <NomiWordmark fontSize={wordSize} className="nomi-brand__word text-nomi-ink" aria-hidden="true" />
    </div>
  )
}

export function NomiLogoMark({ size = 24, className }: NomiLogoMarkProps): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox={NOMI_MARK_VIEWBOX}
      fill="none"
      aria-hidden="true"
      className={cn('nomi-logo-mark', 'block shrink-0', className)}
    >
      <NomiMarkShapes />
    </svg>
  )
}

/**
 * 助手形象（折纸小人）的六种姿态（idle / unread / running / needs-confirm / done / failed）。
 * 状态 → 姿态的映射由宿主做（src/ui/app-shell/shell/nomiEntryLook.ts & AgentPanelV4Panel.tsx），这里只画。
 * 拍板：docs/design/boards/2026-12-26-brand-figure/BrandFigure.board.json。
 */
export type NomiAgentPose = 'idle' | 'unread' | 'running' | 'needs-confirm' | 'done' | 'failed'

type BrandPlaces = typeof BRAND_PLACES
/** 只有 src/design/brandPlaces.mts 里 shows === 'figure' 的位置能传进纸人组件；未登记或 logo/none 位置编译不过。 */
export type NomiFigurePlace = {
  [K in keyof BrandPlaces]: BrandPlaces[K]['shows'] extends 'figure' ? K : never
}[keyof BrandPlaces]

type NomiAgentFigureProps = {
  place: NomiFigurePlace
  pose?: NomiAgentPose
  /**
   * 槽位里的数字（待确认条数，>0 才画；封顶 NOMI_ENTRY_BADGE_MAX → 「9+」）。
   * 槽位只有一个：数字 / 在跑转圈 / 姿态点三选一，同时出现不了。
   */
  count?: number
  /** 在跑那段转圈上的额外属性（宿主的走查探针，如 data-nomi-entry-progress / data-v4-header-progress）。 */
  ringProps?: Record<`data-${string}`, string | boolean | undefined>
  className?: string
}

// 坐标系 = 透明底原图像素：头框 x300..944 y76..588（644×512）；全身 x270..944 y76..1190（674×1114）。
const FIGURE_HEAD_W = 644
const FIGURE_HEAD_H = 512
const FIGURE_HEAD_VIEWBOX = '300 76 644 512'
const FIGURE_BODY_W = 674
const FIGURE_BODY_H = 1114
const FIGURE_BODY_VIEWBOX = '270 76 674 1114'
const FIGURE_PEEK_BASE_H = 670
const FIGURE_EYE_TILT = -11
const FIGURE_EYE_LEFT = [618, 372] as const
const FIGURE_EYE_RIGHT = [818, 333] as const
const FIGURE_EYE_INK = '#26211d'
const FIGURE_GLYPH_EAR = '#e8694a'

/** 各登记位置对应的宽度（px）：全身 84（项目库 60）、探头头宽 52、头 40、小图标 16。调用处不传 size。 */
const FIGURE_WIDTH: Readonly<Record<NomiFigurePlace, number>> = {
  corner: 52,
  siteHome: 52,
  releaseCover: 52,
  panelGreeting: 84,
  libraryFirstRun: 60,
  panelHeader: 40,
  siteNotFound: 40,
  aiEdit: 16,
  aiRewrite: 16,
  promptRewrite: 16,
}

/** 会呼吸眨眼、承担全屏「至多一个活形象」约束的宿主位置。 */
const FIGURE_LIVE_PLACES: ReadonlySet<NomiFigurePlace> = new Set(['corner', 'panelHeader', 'panelGreeting'])

/** 探头露出高度偏移（以头宽 52 为基准）：要你点头就站高，出错就缩下去。 */
const FIGURE_RISE: Readonly<Record<NomiAgentPose, number>> = {
  idle: 0,
  unread: 2,
  running: -3,
  'needs-confirm': 9,
  done: 5,
  failed: -17,
}

/** 约 20 秒眨一次眼；眨眼本身 600ms（与 tailwind.config.ts 的 nomi-agent-blink 同一个数）。组件常量，不是全局 token。 */
const NOMI_AGENT_BLINK_EVERY_MS = 20_000
const AGENT_BLINK_MS = 600

/**
 * 空闲 / 有新消息时约 20 秒眨一下：定时器给根加一次 data-blink、眨完摘掉（不进 React state）。
 * 窗口在后台或系统开了减弱动效就这一轮不眨；不用无限循环的 CSS 动画，空闲时没有在跑的动画。
 */
function useAgentBlink(root: React.RefObject<HTMLSpanElement | null>, enabled: boolean): void {
  React.useEffect(() => {
    const element = root.current
    if (!enabled || !element || typeof element.setAttribute !== 'function' || typeof element.removeAttribute !== 'function') return undefined
    let open: ReturnType<typeof setTimeout> | undefined
    const tick = (): void => {
      if (document.hidden || shouldReduceMotion()) return
      element.setAttribute('data-blink', '')
      open = setTimeout(() => element.removeAttribute('data-blink'), AGENT_BLINK_MS)
    }
    const timer = setInterval(tick, NOMI_AGENT_BLINK_EVERY_MS)
    return () => {
      clearInterval(timer)
      if (open) clearTimeout(open)
      element.removeAttribute('data-blink')
    }
  }, [root, enabled])
}

function renderFigureEyes(pose: NomiAgentPose, live: boolean): JSX.Element {
  const blinkClass = live && (pose === 'idle' || pose === 'unread')
    ? 'origin-center [transform-box:fill-box] group-data-[blink]/agent-face:animate-nomi-agent-blink motion-reduce:animate-none'
    : undefined
  const ellipse = (c: readonly [number, number], rx: number, ry: number, dx = 0, dy = 0): JSX.Element => (
    <g transform={`rotate(${FIGURE_EYE_TILT} ${c[0]} ${c[1]})`}>
      <ellipse
        cx={c[0] + dx}
        cy={c[1] + dy}
        rx={rx}
        ry={ry}
        fill={FIGURE_EYE_INK}
        className={blinkClass}
        data-nomi-agent-eye=""
      />
    </g>
  )
  if (pose === 'done') {
    const arc = (c: readonly [number, number]): JSX.Element => (
      <path
        d={`M ${c[0] - 44} ${c[1] + 20} q 44 -66 88 0`}
        transform={`rotate(${FIGURE_EYE_TILT} ${c[0]} ${c[1]})`}
        fill="none"
        stroke={FIGURE_EYE_INK}
        strokeWidth={25}
        strokeLinecap="round"
      />
    )
    return <g data-nomi-agent-smile="">{arc(FIGURE_EYE_LEFT)}{arc(FIGURE_EYE_RIGHT)}</g>
  }
  if (pose === 'failed') {
    const bar = (c: readonly [number, number]): JSX.Element => (
      <path
        d={`M ${c[0] - 36} ${c[1]} h 72`}
        transform={`rotate(${FIGURE_EYE_TILT} ${c[0]} ${c[1]})`}
        stroke={FIGURE_EYE_INK}
        strokeWidth={24}
        strokeLinecap="round"
      />
    )
    return <g data-nomi-agent-flat="">{bar(FIGURE_EYE_LEFT)}{bar(FIGURE_EYE_RIGHT)}</g>
  }
  if (pose === 'running') {
    return (
      <g
        className={live ? 'animate-nomi-agent-scan motion-reduce:animate-none' : undefined}
        style={live ? ({ '--nomi-agent-u': '20px' } as CSSProperties) : undefined}
      >
        {ellipse(FIGURE_EYE_LEFT, 37, 27, -6, 34)}
        {ellipse(FIGURE_EYE_RIGHT, 35, 26, -6, 34)}
      </g>
    )
  }
  if (pose === 'unread') {
    return <g>{ellipse(FIGURE_EYE_LEFT, 42, 47, -22, -22)}{ellipse(FIGURE_EYE_RIGHT, 40, 45, -22, -22)}</g>
  }
  if (pose === 'needs-confirm') {
    return <g>{ellipse(FIGURE_EYE_LEFT, 45, 52)}{ellipse(FIGURE_EYE_RIGHT, 43, 50)}</g>
  }
  return <g>{ellipse(FIGURE_EYE_LEFT, 43, 48)}{ellipse(FIGURE_EYE_RIGHT, 41, 46)}</g>
}

function FigureStatusSlot({ pose, count, width, ringProps }: {
  pose: NomiAgentPose
  count?: number
  width: number
  ringProps?: Record<`data-${string}`, string | boolean | undefined>
}): JSX.Element | null {
  if (typeof count === 'number' && count > 0) {
    const label = nomiAgentCountText(count)
    return (
      <b
        data-nomi-agent-count={label}
        data-board="corner.badge-cap"
        className="pointer-events-none absolute right-[-9px] top-[-9px] block h-[17px] min-w-[17px] rounded-full bg-nomi-warning px-1 text-center text-micro font-semibold not-italic tabular-nums leading-[17px] text-nomi-paper ring-[1.5px] ring-nomi-paper"
      >
        {label}
      </b>
    )
  }
  if (pose === 'running') {
    return (
      <span
        {...ringProps}
        className="pointer-events-none absolute right-[-8px] top-[-8px] block size-[17px] animate-nomi-agent-spin rounded-full ring-[0.5px] ring-nomi-line motion-reduce:animate-none"
      >
        <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className="block size-full">
          <circle cx="8" cy="8" r="8" fill="var(--nomi-paper)" />
          <circle cx="8" cy="8" r="5.4" stroke="var(--nomi-accent)" strokeOpacity="0.22" strokeWidth="2.2" />
          <circle
            cx="8"
            cy="8"
            r="5.4"
            stroke="var(--nomi-accent)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeDasharray="12 40"
            transform="rotate(-60 8 8)"
          />
        </svg>
      </span>
    )
  }
  const dotTone = nomiAgentPoseDotTone(pose)
  if (!dotTone) return null
  const dotSize = Math.max(9, Math.round(width * 0.2))
  return (
    <span
      data-nomi-agent-dot={pose}
      className={cn('pointer-events-none absolute right-[-4px] top-[-5px] block rounded-full ring-[1.5px] ring-nomi-paper', NOMI_AGENT_DOT_TONE_CLASS[dotTone])}
      style={{ width: dotSize, height: dotSize }}
    />
  )
}

const PAPER_SHADOW_CLASS = '[filter:drop-shadow(0_0_0.5px_rgba(80,55,30,0.75))_drop-shadow(0_1px_1px_rgba(90,62,34,0.28))_drop-shadow(0_4px_7px_rgba(60,42,24,0.26))] dark:[filter:drop-shadow(0_2px_6px_rgba(0,0,0,0.5))]'
const PEEK_SHADOW_CLASS = '[filter:drop-shadow(0_0_0.6px_rgba(70,50,30,0.6))_drop-shadow(0_2px_5px_rgba(60,42,24,0.22))] dark:[filter:drop-shadow(0_2px_6px_rgba(0,0,0,0.5))]'

/**
 * 助手形象（折纸小人，§3.9 品牌规则）。只收 `place`（来自 src/design/brandPlaces.mts 且 shows === 'figure'），
 * 形态与尺寸由登记表唯一决定，不收 `size`。
 * 所有元素都是装饰：aria-hidden、不吃指针事件，宿主的原生按钮照旧是唯一能点、能 Tab 到的东西。
 * 减弱动效：位移、旋转、跳、扫眼、眨眼全部硬切 / 停下，「在跑」转圈停转但留着。
 */
export function NomiAgentFigure({ place, pose = 'idle', count, ringProps, className }: NomiAgentFigureProps): JSX.Element {
  const form = BRAND_PLACES[place].as
  const width = FIGURE_WIDTH[place]
  const live = FIGURE_LIVE_PLACES.has(place)
  const root = React.useRef<HTMLSpanElement>(null)
  useAgentBlink(root, live && form !== 'glyph' && (pose === 'idle' || pose === 'unread'))

  if (form === 'glyph') {
    return (
      <svg
        width={width}
        height={width}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.9}
        strokeLinejoin="round"
        strokeLinecap="round"
        aria-hidden="true"
        data-nomi-agent-figure="glyph"
        data-nomi-brand-place={place}
        data-board="figure.glyph"
        className={cn('nomi-agent-figure', 'block shrink-0', className)}
      >
        <path d="M7.2 5.9 17.6 3.9q2.3-.4 2.8 1.8l1.5 8q.5 2.4-1.8 3L9.4 19.2q-2 .4-2.6-1.5L5.3 8.6q-.3-2.2 1.9-2.7Z" />
        <path d="M7 5.9 2.6 10.6 6.1 13.6Z" fill={FIGURE_GLYPH_EAR} stroke="none" />
        <circle cx="11.2" cy="11.9" r="1.45" fill="currentColor" stroke="none" />
        <circle cx="17" cy="10.8" r="1.45" fill="currentColor" stroke="none" />
      </svg>
    )
  }

  const morph = 'transition-[height,transform] duration-nomi-morph ease-nomi-morph motion-reduce:transition-none'

  if (form === 'peek') {
    const scale = width / FIGURE_HEAD_W
    const frameW = FIGURE_BODY_W * scale
    const rise = (FIGURE_RISE[pose] * width) / 52
    const frameH = FIGURE_PEEK_BASE_H * scale + rise
    const fullH = FIGURE_BODY_H * scale
    const rot = pose === 'failed' ? 6 : pose === 'running' ? -2 : 0
    return (
      <span
        ref={root}
        aria-hidden="true"
        data-nomi-agent-face={pose}
        data-nomi-agent-figure="peek"
        data-nomi-brand-place={place}
        data-board="figure.peek"
        data-persona-stage={live ? 'live' : undefined}
        className={cn('nomi-agent-figure', 'group/agent-face pointer-events-none relative inline-block shrink-0', morph, className)}
        style={{ width: frameW, height: frameH, '--nomi-agent-u': '2px' } as CSSProperties}
      >
        <span className="pointer-events-none absolute bottom-0 left-[-10px] right-[-10px] top-[-14px] overflow-hidden">
          <span
            className={cn('absolute left-[10px] top-[14px] block', PEEK_SHADOW_CLASS, pose === 'done' && live && 'animate-nomi-agent-hop motion-reduce:animate-none')}
            style={{ width: frameW, height: fullH }}
          >
            <span
              className={cn('absolute inset-0 block', morph)}
              style={{ transformOrigin: '50% 44%', transform: `rotate(${rot}deg)` }}
            >
              <img src={brandFigureBodyUrl} alt="" draggable={false} className="absolute inset-0 block size-full max-w-none select-none" />
              <svg viewBox={FIGURE_BODY_VIEWBOX} fill="none" aria-hidden="true" className="absolute inset-0 block size-full">
                {renderFigureEyes(pose, live)}
              </svg>
            </span>
          </span>
        </span>
        {live ? <FigureStatusSlot pose={pose} count={count} width={width} ringProps={ringProps} /> : null}
      </span>
    )
  }

  const isHead = form === 'head'
  const frameW = width
  const frameH = isHead ? (width * FIGURE_HEAD_H) / FIGURE_HEAD_W : (width * FIGURE_BODY_H) / FIGURE_BODY_W
  const rot = pose === 'failed' ? 9 : 0
  return (
    <span
      ref={root}
      aria-hidden="true"
      data-nomi-agent-face={pose}
      data-nomi-agent-figure={form}
      data-nomi-brand-place={place}
      data-board={`figure.${form}`}
      data-persona-stage={live ? 'live' : undefined}
      className={cn('nomi-agent-figure', 'group/agent-face pointer-events-none relative inline-block shrink-0', className)}
      style={{ width: frameW, height: frameH, '--nomi-agent-u': '2px' } as CSSProperties}
    >
      <span
        className={cn('absolute inset-0 block', PAPER_SHADOW_CLASS, morph, pose === 'done' && live && 'animate-nomi-agent-hop motion-reduce:animate-none')}
        style={{ transform: `rotate(${rot}deg)` }}
      >
        <img
          src={isHead ? brandFigureHeadUrl : brandFigureBodyUrl}
          alt=""
          draggable={false}
          className="absolute inset-0 block size-full max-w-none select-none"
        />
        <svg viewBox={isHead ? FIGURE_HEAD_VIEWBOX : FIGURE_BODY_VIEWBOX} fill="none" aria-hidden="true" className="absolute inset-0 block size-full">
          {renderFigureEyes(pose, live)}
        </svg>
      </span>
      {live ? <FigureStatusSlot pose={pose} count={count} width={width} ringProps={ringProps} /> : null}
    </span>
  )
}

export function NomiLoadingMark({ size = 18, className, label }: NomiLoadingMarkProps): JSX.Element {
  const { t } = useTranslation()
  return (
    <span
      className={cn(
        'nomi-loading-mark',
        'inline-grid place-items-center flex-none leading-none animate-spin motion-reduce:animate-none',
        className,
      )}
      aria-label={label ?? t('common.loading')}
      role="status"
      aria-busy="true"
      style={{ '--nomi-loading-size': `${size}px`, width: `${size}px`, height: `${size}px` } as CSSProperties}
    >
      <NomiLogoMark size={size} className={cn('nomi-loading-mark__logo', 'block')} />
    </span>
  )
}

export function NomiAILabel({ markSize = 22, wordSize = 14, className, suffix = 'AI' }: NomiAILabelProps): JSX.Element {
  const { t } = useTranslation()
  return (
    <div
      className={cn('nomi-ai-label', 'inline-flex items-center gap-2 shrink-0', className)}
      aria-label={t('brand.aiLabel', { suffix })}
    >
      <NomiLogoMark size={markSize} />
      <span className={cn('nomi-ai-label__text', 'leading-none')} style={{ fontSize: wordSize }}>
        <NomiWordmark className="nomi-ai-label__word text-nomi-ink" />
        <span className={cn('nomi-ai-label__suffix', 'font-nomi-display text-nomi-ink-60 tracking-[-0.01em]')}>
          {' '}
          {suffix}
        </span>
      </span>
    </div>
  )
}

export function NomiStepper({ value, onChange, meta, hideMeta = false }: NomiStepperProps): JSX.Element {
  const { t } = useTranslation()
  const visibleValue = value === 'storyboard' ? 'creation' : value
  const tabs: { mode: NomiStepperProps['value']; label: string }[] = [
    { mode: 'creation', label: t('workspace.creationTab') },
    { mode: 'generation', label: t('workspace.generationTab') },
    { mode: 'preview', label: t('workspace.previewTab') },
  ]
  return (
    <nav
      className={cn(
        'nomi-stepper',
        'inline-flex h-7 items-center gap-0.5 p-0.5 rounded-full bg-nomi-ink-10',
      )}
      aria-label={t('workspace.switchLabel')}
    >
      {tabs.map((tab) => (
        <button
          key={tab.mode}
          className={cn(
            'nomi-stepper__step',
            'inline-flex h-6 items-center gap-1.5 px-3 border-0 rounded-full bg-transparent text-nomi-ink-60 font-inherit text-body-sm cursor-pointer',
            'transition-[background,color,box-shadow] ease-nomi-fast',
            'hover:text-nomi-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink',
            'data-[state=active]:bg-nomi-paper data-[state=active]:font-medium data-[state=active]:text-nomi-ink data-[state=active]:shadow-nomi-sm',
          )}
          type="button"
          aria-current={visibleValue === tab.mode ? 'page' : undefined}
          data-state={visibleValue === tab.mode ? 'active' : 'idle'}
          data-mode={tab.mode}
          // 无障碍名只是阶段名（「生成」）：进度（「5/6」）是附属信息，进名字会让「按名字找这一步」的读屏与走查全部对不上
          // （10-09 实测：getByRole('button', { name: 'Generate', exact: true }) 因名字变成「Generate 0/1」而落空）。
          aria-label={tab.label}
          title={tab.mode !== 'storyboard' && meta?.[tab.mode] ? `${tab.label} · ${meta[tab.mode]}` : undefined}
          onClick={() => onChange(tab.mode)}
        >
          {tab.label}
          {tab.mode !== 'storyboard' && meta?.[tab.mode] ? (
            <span className={cn('text-micro font-normal tabular-nums text-nomi-ink-40', hideMeta && 'hidden')} data-stepper-meta={tab.mode} aria-hidden="true">{meta[tab.mode]}</span>
          ) : null}
        </button>
      ))}
    </nav>
  )
}
