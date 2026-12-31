import { type JSX, cloneElement, isValidElement, memo, useId, useMemo, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { IconPhoto } from '@tabler/icons-react'
import { defaultRehypePlugins, Streamdown, type Components, type PluginConfig, type StreamdownProps } from 'streamdown'
import { createCodePlugin } from '@streamdown/code'
import { cjk } from '@streamdown/cjk'
import { codeFenceTypeface } from './codeFenceTypeface'
import type { V4AssistantStatus } from '../ai/v4/agentPanelV4Types'

/**
 * Insert a missing space in line-leading ATX headings like `#开场分镜` or `###镜头一`
 * while skipping fenced code blocks (` ``` ` / `~~~`), multi-line inline code spans,
 * numeric `#01` tokens, and hex color literals like `#fff` / `#ff00aa`.
 */
// eslint-disable-next-line react-refresh/only-export-components -- Pure heading normalizer owned by NomiMarkdown; keeps single markdown owner without adding a new file.
export function normalizeMarkdownHeadings(text: string): string {
  if (!text) return text
  const parts = text.split(/(\r?\n)/)
  let fence: { char: '`' | '~'; length: number } | null = null
  let inlineTickLength = 0

  for (let index = 0; index < parts.length; index += 2) {
    const line = parts[index]!
    const fenceMatch = line.match(/^[ ]{0,3}(`{3,}|~{3,})(.*)$/)

    if (fence) {
      if (
        fenceMatch &&
        fenceMatch[1]![0] === fence.char &&
        fenceMatch[1]!.length >= fence.length &&
        /^\s*$/.test(fenceMatch[2] ?? '')
      ) {
        fence = null
      }
      continue
    }

    if (fenceMatch) {
      const marker = fenceMatch[1]!
      const info = fenceMatch[2] ?? ''
      // CommonMark: backtick fence info strings cannot contain backticks (otherwise it is inline code).
      if (marker[0] === '~' || !info.includes('`')) {
        fence = { char: marker[0] as '`' | '~', length: marker.length }
        inlineTickLength = 0
        continue
      }
    }

    if (/^\s*$/.test(line)) {
      inlineTickLength = 0
      continue
    }

    if (inlineTickLength === 0) {
      const hexColor = /^[ ]{0,3}#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![0-9a-zA-Z_\u4e00-\u9fff])/
      if (!hexColor.test(line)) {
        parts[index] = line.replace(/^([ ]{0,3})(#{1,6})([^\s#\d])/, '$1$2 $3')
      }
    }

    // Track inline code backtick spans across lines within the same paragraph.
    let cursor = 0
    while (cursor < line.length) {
      if (line[cursor] !== '`') {
        cursor += 1
        continue
      }
      let runLength = 1
      while (cursor + runLength < line.length && line[cursor + runLength] === '`') {
        runLength += 1
      }
      if (inlineTickLength === 0) {
        inlineTickLength = runLength
      } else if (inlineTickLength === runLength) {
        inlineTickLength = 0
      }
      cursor += runLength
    }
  }

  return parts.join('')
}

/** Single Markdown owner. Streamdown owns parsing, streaming, code source and copy.
 * The component map only supplies Nomi typography and local-first link/image policy. */
/** `agent-v4` = 面板里的小字（收据、确认卡）；`agent-answer` = 助手对你说的话，一整段要读的正文。 */
type MarkdownProfile = 'agent-v4' | 'agent-answer'

/** The slice of the hast tree a fenced block exposes: `<pre><code class="language-x">text</code></pre>`. */
type FenceNode = { type?: string; tagName?: string; value?: string; properties?: { className?: unknown }; children?: FenceNode[] }

function fenceOf(pre: FenceNode | undefined): { language: string; source: string } {
  const code = pre?.children?.find((child) => child.type === 'element' && child.tagName === 'code')
  const classNames = Array.isArray(code?.properties?.className) ? code.properties.className.map(String) : []
  const language = classNames.find((name) => name.startsWith('language-'))?.slice('language-'.length) ?? ''
  const text = (node: FenceNode | undefined): string => node?.type === 'text' ? node.value ?? '' : (node?.children ?? []).map(text).join('')
  return { language, source: text(code) }
}

/** 自己认得的链接由用的人画（助手回话里的「指到的东西」）；不认得就返回 null，照普通链接走。 */
export type MarkdownLinkRenderer = (href: string, words: string) => JSX.Element | null

/** 库自带的清洗只留网页协议，`nomi:` 会被整条抹掉：在它那份名单里添上这一种，其余照旧。 */
const rehypePlugins: StreamdownProps['rehypePlugins'] = Object.entries(defaultRehypePlugins).map(([name, plugin]) => {
  if (name !== 'sanitize' || !Array.isArray(plugin)) return plugin
  const [sanitize, schema] = plugin as [never, { protocols?: { href?: string[] } }]
  return [sanitize, { ...schema, protocols: { ...schema.protocols, href: [...(schema.protocols?.href ?? []), 'nomi'] } }]
})

const wordsOf = (node: unknown): string => typeof node === 'string' ? node
  : Array.isArray(node) ? node.map(wordsOf).join('')
    : isValidElement<{ children?: unknown }>(node) ? wordsOf(node.props.children) : ''

function makeComponents(compact: boolean, profile: MarkdownProfile | undefined, imageLabel: string, renderLink?: MarkdownLinkRenderer): Components {
  const pMy = compact ? 'my-1' : 'my-2'
  const hMt = compact ? 'mt-2.5' : 'mt-4'
  const hMb = compact ? 'mb-1' : 'mb-2'
  const flat = profile !== undefined
  const answer = profile === 'agent-answer'
  const h1 = compact ? 'text-title' : 'text-h2'
  const h2 = compact ? 'text-body' : 'text-title'
  const h3 = compact && !answer ? 'text-body-sm' : 'text-body'
  const bodyText = `${flat && !answer ? 'text-body-sm' : 'text-body'} leading-relaxed ${answer ? 'text-nomi-ink' : 'text-nomi-ink-80'}`
  const cell = answer ? 'text-body-sm' : 'text-caption'
  return {
    h1: ({ node: _n, ...p }) => <h1 className={`${h1} font-semibold leading-snug text-nomi-ink ${hMt} ${hMb} first:mt-0`} {...p} />,
    h2: ({ node: _n, ...p }) => <h2 className={`${h2} font-semibold leading-snug text-nomi-ink ${hMt} ${hMb} first:mt-0`} {...p} />,
    h3: ({ node: _n, ...p }) => <h3 className={`${h3} font-semibold leading-snug text-nomi-ink ${hMt} ${hMb} first:mt-0`} {...p} />,
    h4: ({ node: _n, ...p }) => <h4 className={`text-body-sm font-medium text-nomi-ink ${hMt} ${hMb}`} {...p} />,
    h5: ({ node: _n, ...p }) => <h5 className={`text-caption font-semibold text-nomi-ink ${hMt} ${hMb}`} {...p} />,
    h6: ({ node: _n, ...p }) => <h6 className={`text-caption font-medium text-nomi-ink-80 ${hMt} ${hMb}`} {...p} />,
    p: ({ node: _n, ...p }) => <p className={`${bodyText} ${pMy}`} {...p} />,
    ul: ({ node: _n, className, ...p }) => {
      const isTask = /contains-task-list/.test(className || '')
      return <ul className={`${isTask ? 'list-none pl-5' : `list-disc pl-5 ${answer ? 'marker:text-micro marker:text-nomi-ink-40' : ''}`} ${pMy} ${bodyText}`} {...p} />
    },
    ol: ({ node: _n, ...p }) => <ol className={`list-decimal pl-5 ${pMy} ${bodyText}`} {...p} />,
    li: ({ node: _n, className, ...p }) => <li className={`${answer ? 'my-1' : 'my-0.5'} ${/task-list-item/.test(className || '') ? 'list-none' : ''}`.trim()} {...p} />,
    a: ({ node: _n, children, href = '', ...p }) => {
      const own = renderLink?.(href, wordsOf(children))
      if (own) return own
      const external = /^https?:\/\//i.test(href)
      const anchor = href.startsWith('#')
      if (!external && !anchor) return <span>{children}</span>
      return <a {...p} href={href} onClick={anchor ? (event) => {
        // HashRouter owns location.hash; document references must scroll without navigation.
        event.preventDefault()
        document.getElementById(href.slice(1))?.scrollIntoView({ block: 'nearest' })
      } : undefined} className="text-nomi-accent underline underline-offset-2 [overflow-wrap:anywhere]" target={external ? '_blank' : undefined} rel={external ? 'noreferrer' : undefined}>{children}{external && flat ? <span aria-hidden="true" className="ml-0.5 no-underline">↗</span> : null}</a>
    },
    blockquote: ({ node: _n, ...p }) => <blockquote className={`border-l-2 border-nomi-line pl-3 ${pMy} text-nomi-ink-60`} {...p} />,
    hr: ({ node: _n, ...p }) => <hr className="border-nomi-line my-3" {...p} />,
    strong: ({ node: _n, ...p }) => <strong className="font-semibold text-nomi-ink" {...p} />,
    del: ({ node: _n, ...p }) => <del className="line-through text-nomi-ink-60" {...p} />,
    inlineCode: ({ node: _n, ...p }) => <code className="font-nomi-mono text-caption bg-nomi-ink-05 rounded-nomi-sm px-1 py-0.5 [overflow-wrap:anywhere]" {...p} />,
    // Do not request model-provided image URLs automatically. Preserve an explicit entry.
    img: ({ node: _n, alt, src }) => {
      const content = <><IconPhoto size={12} />{alt || imageLabel}</>
      const skin = 'inline-flex items-center gap-1 rounded-nomi-sm border border-nomi-line bg-nomi-ink-05 px-1.5 py-0.5 text-caption text-nomi-ink-60'
      return src && /^https?:\/\//i.test(src)
        ? <a className={skin} href={src} target="_blank" rel="noreferrer">{content}</a>
        : <span className={skin}>{content}</span>
    },
    // GFM 表格：Claude 去竖线水平发丝线风格 + 整体可横向滚动（窄聊天列不溢出/不撑破气泡）。
    table: ({ node: _n, ...p }) => (
      <div className={`${pMy} max-w-full overflow-x-auto`}>
        <table className={`w-full border-collapse ${cell}`} {...p} />
      </div>
    ),
    thead: ({ node: _n, ...p }) => <thead {...p} />,
    tbody: ({ node: _n, ...p }) => <tbody className="[&_tr:last-child_td]:border-b-0" {...p} />,
    th: ({ node: _n, ...p }) => <th className="border-b border-nomi-line px-2 py-1.5 text-left text-micro font-semibold text-nomi-ink-40 first:pl-0" {...p} />,
    td: ({ node: _n, ...p }) => <td className={`border-b border-nomi-line-soft px-2 py-2 align-top ${cell} text-nomi-ink first:pl-0`} {...p} />,
    // 任务清单复选框（GFM 输出 disabled input）：token 强调色 + 与文字对齐。
    input: ({ node: _n, ...p }) => <input className="mr-1.5 align-middle accent-nomi-accent" {...p} disabled />,
    // Streamdown's own `pre` without its wrapper div (it only carries the fade animation, which is off here):
    // mark the child as a block, and tag code vs pasteable text so the one skin below can pick the typeface.
    pre: ({ node, children }) => {
      if (!isValidElement(children)) return children
      const fence = fenceOf(node as FenceNode | undefined)
      const typeface = codeFenceTypeface(fence.language, fence.source, (language) => plugins.code?.supportsLanguage(language) ?? false)
      return cloneElement(children as ReactElement<Record<string, unknown>>, { 'data-block': 'true', 'data-nomi-code': typeface })
    },
  }
}

// Shiki keeps its tokenizer/cache; theme values follow the same Nomi tokens in both modes.
const theme = {
  // The code-block container owns the one surface; the highlighted body stays transparent on top of it.
  name: 'nomi', fg: 'var(--nomi-ink-80)', bg: 'transparent',
  tokenColors: [
    { scope: ['comment', 'punctuation.definition.comment'], settings: { foreground: 'var(--nomi-ink-40)' } },
    { scope: ['keyword', 'storage'], settings: { foreground: 'var(--nomi-accent)' } },
    { scope: ['string'], settings: { foreground: 'var(--nomi-success)' } },
    { scope: ['constant.numeric', 'constant.language'], settings: { foreground: 'var(--nomi-warning)' } },
    { scope: ['entity.name.function', 'support.function'], settings: { foreground: 'var(--nomi-info-ink)' } },
  ],
}
// remend（Streamdown 给没写完的字补收尾符号的那一步）在 package.json 的 overrides 里钉在 1.4.0：1.5 起它按英文规则认强调符，
// 跟下面的 cjk 插件对不上，**「重点」** 后面会多出一对星号。上游 vercel/streamdown#872 发版后删掉这条锁定。
const plugins: PluginConfig = { code: createCodePlugin({ themes: [theme, theme] }), cjk }
const controls = { code: { copy: true, download: false }, table: false, image: false }

export const NomiMarkdown = memo(function NomiMarkdown({
  children, compact = false, profile, status = 'complete', copyLabel, imageLabel, renderLink,
}: {
  children: string
  compact?: boolean
  profile?: MarkdownProfile
  /** 只有还没写完的字（正在写 / 被中途停下）才补收尾符号；写完的原样排版，一个字符都不添。 */
  status?: V4AssistantStatus
  copyLabel?: string
  imageLabel?: string
  /** 给一个模块里的常量函数：每次换新的会让整段重排。 */
  renderLink?: MarkdownLinkRenderer
}): JSX.Element {
  const { t } = useTranslation()
  const id = useId()
  const components = useMemo(() => makeComponents(compact, profile, imageLabel ?? t('agentPanelV4.image'), renderLink), [compact, profile, imageLabel, renderLink, t])
  const remarkRehypeOptions = useMemo(() => ({ clobberPrefix: `nomi-${id}-` }), [id])
  const normalizedChildren = useMemo(() => normalizeMarkdownHeadings(children), [children])
  // Code-block skin: Streamdown ships a card (border + header + bordered action pill) around a second bordered
  // body. Nomi keeps one surface — the container — hides the language header, turns the action pill into a
  // 24px ghost icon by moving Streamdown's own corner box to 4px, and wraps lines instead of scrolling sideways.
  // `data-nomi-code` (set by the `pre` adapter above) switches pasteable prose fences to the body typeface.
  return (
    <div className="min-w-0 [overflow-wrap:anywhere]">
      <Streamdown components={components} plugins={plugins} rehypePlugins={rehypePlugins} controls={controls}
        mode="streaming" isAnimating={status === 'streaming'} caret="block" parseIncompleteMarkdown={status !== 'complete'}
        skipHtml remarkRehypeOptions={remarkRehypeOptions} lineNumbers={false}
        codeBlockMaxHeight={0} tableMaxHeight={0}
        translations={{ copyCode: copyLabel ?? t('agentPanelV4.copy'), copied: t('libraries.prompt.preview.copied') }}
        className={`${profile === 'agent-answer' ? 'space-y-2.5' : 'space-y-1'} [&_[data-streamdown=code-block]]:my-2 [&_[data-streamdown=code-block]]:rounded-nomi [&_[data-streamdown=code-block]]:gap-0 [&_[data-streamdown=code-block]]:p-0 [&_[data-streamdown=code-block]]:border [&_[data-streamdown=code-block]]:border-nomi-line-soft [&_[data-streamdown=code-block]]:bg-nomi-bg [&_[data-streamdown=code-block]]:text-nomi-ink-80 [&_[data-streamdown=code-block-header]]:hidden [&_[data-streamdown=code-block]>div:has(>[data-streamdown=code-block-actions])]:top-1 [&_[data-streamdown=code-block]>div:has(>[data-streamdown=code-block-actions])]:right-1 [&_[data-streamdown=code-block-actions]]:border-0 [&_[data-streamdown=code-block-actions]]:bg-transparent [&_[data-streamdown=code-block-actions]]:p-0 [&_[data-streamdown=code-block-actions]]:[backdrop-filter:none] [&_[data-streamdown=code-block-copy-button]]:grid [&_[data-streamdown=code-block-copy-button]]:size-6 [&_[data-streamdown=code-block-copy-button]]:place-items-center [&_[data-streamdown=code-block-copy-button]]:rounded-nomi-sm [&_[data-streamdown=code-block-copy-button]]:p-0 [&_[data-streamdown=code-block-copy-button]]:text-nomi-ink-40 [&_[data-streamdown=code-block-copy-button]:hover]:bg-nomi-ink-10 [&_[data-streamdown=code-block-copy-button]:hover]:text-nomi-ink [&_[data-streamdown=code-block-body]]:rounded-none [&_[data-streamdown=code-block-body]]:border-0 [&_[data-streamdown=code-block-body]]:bg-transparent [&_[data-streamdown=code-block-body]]:p-0 [&_pre]:whitespace-pre-wrap [&_pre]:[overflow-wrap:anywhere] [&_pre]:py-2.5 [&_pre]:pl-3 [&_pre]:pr-8 [&_pre]:font-nomi-mono [&_pre]:text-caption [&_pre]:leading-relaxed [&_pre_code]:font-nomi-mono [&_[data-nomi-code=prose]_pre]:font-nomi-sans [&_[data-nomi-code=prose]_pre]:text-body-sm [&_[data-nomi-code=prose]_code]:font-nomi-sans`}>
        {normalizedChildren}
      </Streamdown>
    </div>
  )
})
