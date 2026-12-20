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

/**
 * 标的三笔（左竖、斜柱、右竖），按从左到右的顺序。品牌标和回复尾状态行的三柱共用这一份几何，
 * 改一处两处一起变。`classNames` 给每一笔单独挂动画（三柱错峰）。
 */
function NomiMarkStrokes({ fill, classNames }: { fill: string; classNames?: readonly [string, string, string] }): JSX.Element {
  return (
    <>
      <rect x="5.5" y="5.5" width="4" height="17" rx="1.2" fill={fill} className={classNames?.[0]} />
      <polygon points="9.5,5.5 13.5,5.5 18.5,22.5 14.5,22.5" fill={fill} className={classNames?.[1]} />
      <rect x="18.5" y="5.5" width="4" height="17" rx="1.2" fill={fill} className={classNames?.[2]} />
    </>
  )
}

function NomiMarkShapes(): JSX.Element {
  return (
    <>
      <rect width="28" height="28" rx="7" fill="var(--nomi-logo-ground)" />
      <NomiMarkStrokes fill="white" />
    </>
  )
}

const PULSE_STROKE = 'origin-center [transform-box:fill-box] motion-reduce:animate-none'
const PULSE_LIVE: readonly [string, string, string] = [
  `${PULSE_STROKE} animate-nomi-pulse-stroke`,
  `${PULSE_STROKE} animate-nomi-pulse-stroke-2`,
  `${PULSE_STROKE} animate-nomi-pulse-stroke-3`,
]

/**
 * 回复尾状态行的三柱（P0-U1 板 `tail.b2-mark`）：品牌标去掉底块，颜色跟 `currentColor`。
 * `live` 时三笔错峰律动（只动 scaleY + opacity，走合成层）；不 live（已停止）、减弱动效时静止。
 * 面板收起时整棵树挪进 `hidden` 容器，动画随 display:none 自然不跑。
 */
export function NomiPulseMark({ live, size = 14, className }: { live: boolean; size?: number; className?: string }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox={NOMI_MARK_VIEWBOX} aria-hidden="true" className={cn('shrink-0', className)} data-nomi-pulse-mark={live ? 'live' : 'still'}>
      <NomiMarkStrokes fill="currentColor" {...(live ? { classNames: PULSE_LIVE } : {})} />
    </svg>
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
 * Agent 形象（Nomi 这个角色）的六种姿态（Option 2A v3：idle / unread / running / needs-confirm / done / failed）。
 * 状态 → 姿态的映射由宿主做（src/ui/app-shell/shell/nomiEntryLook.ts & AgentPanelV4Panel.tsx），这里只画。
 * 拍板：docs/design/boards/2026-10-27-agent-persona/（G · 去框：logo 同一块底色、同一个圆角比例的形 + 两只眼）。
 */
export type NomiAgentPose = 'idle' | 'unread' | 'running' | 'needs-confirm' | 'done' | 'failed'

type NomiAgentFaceProps = {
  pose?: NomiAgentPose
  /**
   * live = 活形象（D7 开合移交舞台：收起时住 ShellAgentHost 右下角 36×36 小方里的 28 舞台，打开时坐镇 AgentPanelV4Panel 头部 38px）：
   *   28 个形象单位的方舞台，状态之间连续形变、眨眼、在跑转弧；
   * mark = 静态脸：填满 size×size 的方框，空闲那一副长相，没有任何动效、没有状态。
   */
  variant?: 'live' | 'mark'
  /** live：舞台边长（默认 38 = 面板头部；收起入口传 28）；mark：方框边长（默认 16）。 */
  size?: number
  /**
   * 槽位里的数字（待确认条数，>0 才画；封顶 NOMI_ENTRY_BADGE_MAX → 「9+」）。槽位只有一个：画数字时不画姿态的点，
   * 没有数字时按姿态画点——同一个槽要么点要么数字，同时出现不了（NomiCornerEntry 板）。
   */
  count?: number
  /** 在跑那段弧上的额外属性（宿主的走查探针，如 data-nomi-entry-progress / data-v4-header-progress）。 */
  ringProps?: Record<`data-${string}`, string | boolean | undefined>
  className?: string
}

/** 舞台边长（形象单位）。空闲身体 22、圆角 5.5 = 边长 25%，与 logo mark（28 / rx 7）同一比例。 */
const AGENT_STAGE_UNITS = 28
type AgentBodyGeometry = { right: number; top: number; width: number; height: number; radius: number; rotate: number }
type AgentEyeGeometry = { top: number; width: number; height: number; radius: number; left: readonly [number, number]; opacity: number }
type AgentPoseGeometry = { body: AgentBodyGeometry; eyes: AgentEyeGeometry }

// 眼睛按 Obvious 的比例收一轮（NomiCornerEntry 板 T1）：更小更近，去掉「暂停 ⏸」的观感。
const AGENT_IDLE_EYES: AgentEyeGeometry = { top: 6.4, width: 3.0, height: 6.0, radius: 1.5, left: [7.0, 12.0], opacity: 1 }
const AGENT_IDLE_BODY: AgentBodyGeometry = { right: 3, top: 3, width: 22, height: 22, radius: 5.5, rotate: 0 }
const NOMI_AGENT_POSES: Readonly<Record<NomiAgentPose, AgentPoseGeometry>> = {
  idle: { body: AGENT_IDLE_BODY, eyes: AGENT_IDLE_EYES },
  // 有新消息：眼睛往屏幕里（左上）看 + 右上 accent 点。
  unread: { body: AGENT_IDLE_BODY, eyes: { ...AGENT_IDLE_EYES, top: 5.4, left: [6.2, 11.2] } },
  // 在跑：变圆 20×20u，眼睛低头扫视 + 外圈 crisp SVG 转弧。
  running: { body: { right: 4, top: 4, width: 20, height: 20, radius: 10, rotate: 0 }, eyes: { ...AGENT_IDLE_EYES, top: 8.0, height: 4.2, left: [6.4, 11.4] } },
  // 等你确认：高耸警觉眼 + 右上 warning 点。
  'needs-confirm': { body: AGENT_IDLE_BODY, eyes: { top: 5.1, width: 3.2, height: 8.0, radius: 1.6, left: [6.9, 11.9], opacity: 1 } },
  // 刚做完：25×20u 落定身体 + crisp SVG 弧形笑眼 + 右上 success 点。
  done: { body: { right: 1.5, top: 4.5, width: 25, height: 20, radius: 8.5, rotate: 0 }, eyes: { ...AGENT_IDLE_EYES, top: 8.6, height: 0, opacity: 0, left: [7.8, 13.2] } },
  // 出错：身体歪 -9°，平眼 + 右上 danger 点。
  failed: { body: { ...AGENT_IDLE_BODY, top: 3.5, height: 21, rotate: -9 }, eyes: { ...AGENT_IDLE_EYES, top: 9.7, width: 3.4, height: 1.6, radius: 0.8, left: [6.4, 11.4] } },
}

/** 约 20 秒眨一次眼；眨眼本身 600ms（与 tailwind.config.ts 的 nomi-agent-blink 同一个数）。组件常量，不是全局 token。 */
const NOMI_AGENT_BLINK_EVERY_MS = 20_000
const AGENT_BLINK_MS = 600

const au = (value: number): string => `calc(var(--nomi-agent-u) * ${value})`

function bodyStyle(pose: NomiAgentPose): CSSProperties {
  const body = NOMI_AGENT_POSES[pose].body
  return { right: au(body.right), top: au(body.top), width: au(body.width), height: au(body.height), borderRadius: au(body.radius), transform: `rotate(${body.rotate}deg)` }
}

function eyeStyle(pose: NomiAgentPose, side: 0 | 1): CSSProperties {
  const eyes = NOMI_AGENT_POSES[pose].eyes
  return { top: au(eyes.top), left: au(eyes.left[side]), width: au(eyes.width), height: au(eyes.height), borderRadius: au(eyes.radius), opacity: eyes.opacity }
}

/**
 * 空闲 / 有新消息时约 20 秒眨一下：定时器给脸根加一次 data-blink、眨完摘掉（不进 React state）。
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

/**
 * Agent 形象（§3.9 第七个品牌组件）。只画、不判断：姿态由宿主传；眼睛不跟鼠标（NomiEntryTopbar 板「不做」）。
 * 所有元素都是装饰：aria-hidden、不吃指针事件，宿主的原生按钮照旧是唯一能点、能 Tab 到的东西。
 * 减弱动效：形变、跳、扫眼、眨眼全部硬切 / 停下，「在跑」那段弧停转但留着。
 */
export function NomiAgentFace({ pose = 'idle', variant = 'live', size, count, ringProps, className }: NomiAgentFaceProps): JSX.Element {
  const root = React.useRef<HTMLSpanElement>(null)
  useAgentBlink(root, variant === 'live' && (pose === 'idle' || pose === 'unread'))
  if (variant === 'mark') {
    // 静态脸：与活形象空闲时同一套几何（身体 22、圆角 5.5、眼睛取 AGENT_IDLE_EYES），按方框等比缩放。
    const side = size ?? 16
    return (
      <svg width={side} height={side} viewBox="0 0 22 22" fill="none" aria-hidden="true" className={cn('nomi-agent-face', 'block shrink-0', className)} data-nomi-agent-face="mark">
        <rect width={AGENT_IDLE_BODY.width} height={AGENT_IDLE_BODY.height} rx={AGENT_IDLE_BODY.radius} className="fill-[var(--nomi-logo-ground)] dark:fill-nomi-ink" />
        {AGENT_IDLE_EYES.left.map((x) => (
          <rect key={x} x={x} y={AGENT_IDLE_EYES.top} width={AGENT_IDLE_EYES.width} height={AGENT_IDLE_EYES.height} rx={AGENT_IDLE_EYES.radius} className="fill-nomi-media-ink dark:fill-nomi-bg" />
        ))}
      </svg>
    )
  }
  const stage = size ?? 38
  const morph = 'duration-nomi-morph ease-nomi-morph motion-reduce:transition-none'
  const dotTone = nomiAgentPoseDotTone(pose)
  const showCount = typeof count === 'number' && count > 0
  return (
    <span
      ref={root}
      aria-hidden="true"
      data-nomi-agent-face={pose}
      data-persona-stage="live"
      className={cn('nomi-agent-face', 'group/agent-face pointer-events-none absolute inset-0 block', className)}
      style={{ '--nomi-agent-u': `${stage / AGENT_STAGE_UNITS}px` } as CSSProperties}
    >
      <span
        className={cn('absolute right-0 top-0 block', pose === 'done' && 'animate-nomi-agent-hop motion-reduce:animate-none')}
        style={{ width: au(AGENT_STAGE_UNITS), height: au(AGENT_STAGE_UNITS) }}
      >
        <span
          className={cn(
            'absolute block overflow-hidden shadow-nomi-md ring-1',
            'transition-[right,top,width,height,border-radius,box-shadow,transform,background-color]',
            morph,
            // 暗色模式切高对比浅底身体（ink）+ 深色眼睛（bg），确保在暗底面板 / 画布上清晰立住。
            'bg-[var(--nomi-logo-ground)] ring-nomi-media-ink/30 dark:bg-nomi-ink dark:ring-nomi-line',
          )}
          style={bodyStyle(pose)}
          data-nomi-agent-body=""
        >
          {([0, 1] as const).map((side) => (
            <span
              key={side}
              className={cn(
                'absolute block bg-nomi-media-ink transition-[left,top,width,height,border-radius,opacity,background-color] dark:bg-nomi-bg',
                morph,
                pose === 'running' && 'animate-nomi-agent-scan motion-reduce:animate-none',
                (pose === 'idle' || pose === 'unread') && 'group-data-[blink]/agent-face:animate-nomi-agent-blink motion-reduce:animate-none',
              )}
              style={eyeStyle(pose, side)}
              data-nomi-agent-eye=""
            />
          ))}
          <svg
            viewBox="0 0 25 20"
            fill="none"
            aria-hidden="true"
            data-nomi-agent-smile=""
            className={cn(
              'pointer-events-none absolute inset-0 size-full text-nomi-media-ink transition-opacity dark:text-nomi-bg',
              morph,
              pose === 'done' ? 'opacity-100' : 'opacity-0',
            )}
          >
            <path d="M 6.2 10.8 Q 8.8 7.4 11.4 10.8" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
            <path d="M 13.6 10.8 Q 16.2 7.4 18.8 10.8" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
          </svg>
        </span>
        {pose === 'running' ? (
          // 在跑：外圈 crisp SVG accent 弧绕着转；减弱动效时停转，弧留着，看得出在跑。
          <span
            {...ringProps}
            className="pointer-events-none absolute inset-0 block animate-nomi-agent-spin motion-reduce:animate-none"
          >
            <svg viewBox="0 0 28 28" fill="none" className="block size-full" aria-hidden="true">
              <circle cx="14" cy="14" r="12.3" stroke="var(--nomi-accent)" strokeOpacity="0.16" strokeWidth="1.4" />
              <circle
                cx="14"
                cy="14"
                r="12.3"
                stroke="var(--nomi-accent)"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeDasharray="22 56"
              />
            </svg>
          </span>
        ) : null}
        {showCount ? (
          // 槽位（数字）：外探容器右上角；与下面的点二选一。
          <span
            data-nomi-agent-count={nomiAgentCountText(count)}
            className="pointer-events-none absolute grid place-items-center rounded-full bg-nomi-warning text-micro font-semibold tabular-nums leading-none text-nomi-paper ring-[1.5px] ring-nomi-paper"
            style={{ right: au(-7), top: au(-7), minWidth: au(15), height: au(15), paddingInline: au(3) }}
          >
            {nomiAgentCountText(count)}
          </span>
        ) : dotTone ? (
          <span
            data-nomi-agent-dot={pose}
            className={cn('pointer-events-none absolute block rounded-full ring-[1.5px] ring-nomi-paper', NOMI_AGENT_DOT_TONE_CLASS[dotTone])}
            style={{ right: au(0.5), top: au(0.5), width: au(5), height: au(5) }}
          />
        ) : null}
      </span>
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
