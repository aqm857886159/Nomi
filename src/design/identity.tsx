import brandFigureBodyUrl from './assets/brand-figure-body.webp'
import { resolveBrandFigureSize, type NomiAgentPose, type NomiFigurePlace } from './brandPlaces.mjs'
import { type JSX, type CSSProperties, type HTMLAttributes } from 'react'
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
 * 助手形象（折纸小人）。画法照 docs/design/boards/2026-12-26-brand-figure/BrandFigure.board.json：
 * 从一条边后面探出头，姿势、耳朵、眼睛说明它在干什么；状态 → 姿势的映射由宿主做，这里只画。
 */
export type { NomiAgentPose, NomiFigurePlace }

type FigureEyes = 'dot' | 'squint' | 'big' | 'arc' | 'bar'
type FigurePose = Readonly<{ tilt: number; stretch: readonly [number, number]; ear: number; eyes: FigureEyes; look: readonly [number, number]; pupil?: number }>
/** 每个姿势：头歪几度、身子拉伸、耳朵张多开、眼睛哪一种、往哪看。 */
const FIGURE_POSES: Readonly<Record<NomiAgentPose, FigurePose>> = {
  idle: { tilt: 0, stretch: [1, 1], ear: 1, eyes: 'dot', look: [0, 0] },
  unread: { tilt: -9, stretch: [1, 1.03], ear: 1.35, eyes: 'dot', look: [-14, -16], pupil: 1.12 },
  running: { tilt: -3, stretch: [1, 0.95], ear: 0.75, eyes: 'squint', look: [-6, 34] },
  'needs-confirm': { tilt: 3, stretch: [1, 1.05], ear: 1.5, eyes: 'big', look: [0, -4] },
  done: { tilt: 0, stretch: [1, 1], ear: 1.25, eyes: 'arc', look: [0, 0] },
  failed: { tilt: 8, stretch: [1, 0.9], ear: 0.4, eyes: 'bar', look: [0, 0] },
}

// 坐标系 = 透明底原图像素（尺寸真源在 src/design/brandPlaces.mts）。眼珠不走 token：它印在纸上，深色下也不反色。
const FIGURE_BODY_VIEWBOX = '270 76 674 1114'
const FIGURE_INK = '#26211d'
const FIGURE_EYES = [{ x: 618, y: 372, rx: 43, ry: 48 }, { x: 818, y: 333, rx: 41, ry: 46 }] as const
const figureClip = (points: readonly (readonly [number, number])[]): string =>
  `polygon(${points.map(([x, y]) => `${((x + 30) / 674) * 100}% ${(y / 1114) * 100}%`).join(',')})`
/** 同一张图剪成两层：耳朵能单独张合，其余是身子。 */
const FIGURE_EAR_CLIP = figureClip([[122, 66], [222, 410], [240, 514], [150, 494], [30, 484], [-60, 484], [-60, 150]])
const FIGURE_BASE_CLIP = figureClip([[116, 62], [116, 0], [644, 0], [644, 1114], [-60, 1114], [-60, 480], [30, 480], [150, 490], [240, 510], [216, 410]])
const FIGURE_EAR_ORIGIN = `${(152 / 674) * 100}% ${(66 / 1114) * 100}%`

function FigureEye({ eye, pose }: { eye: (typeof FIGURE_EYES)[number]; pose: FigurePose }): JSX.Element {
  const { x, y, rx, ry } = eye
  const transform = `rotate(-11 ${x} ${y})`
  if (pose.eyes === 'arc' || pose.eyes === 'bar') {
    const d = pose.eyes === 'arc' ? `M${x - 46} ${y + 20}q46-70 92 0` : `M${x - 38} ${y}h76`
    return <path d={d} transform={transform} fill="none" stroke={FIGURE_INK} strokeWidth={27} strokeLinecap="round" data-nomi-agent-eye={pose.eyes} />
  }
  const [dx, dy] = pose.look
  const grow = pose.pupil ?? 1
  const [w, h] = pose.eyes === 'squint' ? [37, 24] : pose.eyes === 'big' ? [rx + 9, ry + 11] : [rx * grow, ry * grow]
  return <ellipse cx={x + dx} cy={y + dy} rx={w} ry={h} transform={transform} fill={FIGURE_INK} data-nomi-agent-eye={pose.eyes} />
}

/**
 * 助手形象（折纸小人，§3.9 品牌规则）。只收 `place`（来自 src/design/brandPlaces.mts 且 shows === 'figure'），头多宽、露多少都由登记表定。
 * 自己的下边 = 它躲着的那条边，宿主把它贴在那条边上就行。
 * 全是装饰：aria-hidden、不吃指针事件，宿主的原生按钮照旧是唯一能点、能 Tab 到的东西。
 * 没有计时器，也没有一直转的动画：换姿势时动一下（站起来 360ms，蹲下 150ms，减弱动效时直接换），其余时间一帧不画。
 */
export function NomiAgentFigure({ place, pose = 'idle', facing = 'right', className }: {
  place: NomiFigurePlace
  pose?: NomiAgentPose
  /** 脸朝哪边：站在右半边就看左，免得背对着自己的话和画面。 */
  facing?: 'left' | 'right'
  className?: string
}): JSX.Element {
  const { width, height, fullHeight } = resolveBrandFigureSize(place, pose)
  const look = FIGURE_POSES[pose]
  const move = cn('transition-transform ease-nomi-morph motion-reduce:transition-none', pose === 'failed' ? 'duration-nomi-fast' : 'duration-nomi-spatial')
  const mask = `url("${brandFigureBodyUrl}")`
  // 身子和耳朵各带各的暗边（贴着那条边暗下去一点：纸是插在边后面的，不是搁在线上）：耳朵收拢时，暗边跟着收，不在空处留一块灰。
  const paper = (
    <>
      <img src={brandFigureBodyUrl} alt="" draggable={false} className="block size-full max-w-none select-none" />
      <span
        className="absolute inset-0 block"
        style={{ background: `linear-gradient(transparent ${height * 0.8}px, rgba(0,0,0,.28) ${height}px)`, maskImage: mask, WebkitMaskImage: mask, maskSize: '100% 100%', WebkitMaskSize: '100% 100%' }}
      />
    </>
  )
  return (
    <span
      aria-hidden="true"
      data-nomi-agent-face={pose}
      data-nomi-brand-place={place}
      data-board="figure.peek"
      data-persona-stage={place === 'libraryFirstRun' ? undefined : 'live'}
      className={cn('nomi-agent-figure', 'pointer-events-none relative block shrink-0 [clip-path:inset(-60px_-90px_0)]', className)}
      style={{ width, height }}
    >
      <span className={cn('absolute inset-0 block', facing === 'left' && '-scale-x-100')}>
        <span className={cn('absolute bottom-0 left-0 block dark:brightness-[.88]', move)} style={{ width, height: fullHeight, transform: `translateY(${fullHeight - height}px)` }}>
          <span className={cn('absolute inset-0 block [transform-origin:55%_36%]', move)} style={{ transform: `rotate(${look.tilt}deg) scale(${look.stretch.join(',')})` }}>
            <span className="absolute inset-0 block drop-shadow-[0_2px_5px_rgba(70,48,26,.2)] dark:drop-shadow-[0_2px_5px_rgba(0,0,0,.5)]">
              <span className="relative block size-full" style={{ clipPath: FIGURE_BASE_CLIP }}>{paper}</span>
            </span>
            <span className={cn('absolute inset-0 block', move)} style={{ transformOrigin: FIGURE_EAR_ORIGIN, transform: `rotate(-14.5deg) scaleX(${look.ear}) rotate(14.5deg)` }}>
              <span className="relative block size-full" style={{ clipPath: FIGURE_EAR_CLIP }}>{paper}</span>
            </span>
            <svg viewBox={FIGURE_BODY_VIEWBOX} className="absolute inset-0 block size-full">
              {FIGURE_EYES.map((eye) => <FigureEye key={eye.x} eye={eye} pose={look} />)}
            </svg>
          </span>
        </span>
      </span>
      {pose === 'failed' ? (
        <svg viewBox="0 0 16 16" className="absolute -right-1 -top-1 size-4 rounded-full bg-nomi-danger ring-2 ring-nomi-bg" data-nomi-agent-alert="">
          <path d="M8 3.6v5" stroke="var(--nomi-paper)" strokeWidth="2.3" strokeLinecap="round" />
          <circle cx="8" cy="12" r="1.35" fill="var(--nomi-paper)" />
        </svg>
      ) : null}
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
