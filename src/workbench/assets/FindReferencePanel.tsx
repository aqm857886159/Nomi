/**
 * 「找参考」面板：按平台搜正在跑的素材，挑一条落进项目素材库。
 *
 * 设计（已拍板 2026-09-07）：docs/design/2026-09-07-find-reference-design.md
 * 画布：https://claude.ai/code/artifact/309a8fc2-4599-4f63-8e5b-379e97768ccf
 *
 * 三条来自设计的硬约束，别在维护时改掉：
 *  ① **平台是项目级设定，不是每次搜索的筛选器**（跟分镜画幅同构）——做抖音的人不该每搜一次重选一次。
 *  ② **证据格按平台 derive**：本组件**不认识任何平台**，只按 evidence[] 的顺序渲染前两项 +
 *     `kind==='hot'` 的小标。哪些指标、什么顺序由主进程归一层决定（小红书收藏排点赞前面）。
 *  ③ **转译必须回显且可改**：不回显，用户不知道结果为什么长这样（卡点③b）。
 */
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconPhoto, IconTrendingUp, IconExternalLink, IconPlus } from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { DecisionBar, DesignEmptyState, DesignSearchInput, DesignTextInput, NomiSelect, WorkbenchButton } from '../../design'
import { isConfirmEnter } from '../generationCanvas/spend/confirmEnter'
import { isPromptCompositionKey } from './promptSuggestionMenu'
import { publicEstimateUsd } from '../generationCanvas/spend/sendCostFormat'
import { containsHan, useReferenceTranslation } from './useReferenceTranslation'
import { AD_OBJECTIVES, AD_PERIODS, regionName, type ReferenceFilters } from './referenceFilters'
import { getDesktopBridge } from '../../desktop/bridge'
import { toast } from '../../ui/toast'
import { tikhubErrorKindOf } from '../../../electron/shared/contracts/tikhubErrorKinds'
import { TIKHUB_ERROR_KEY } from './pasteShareLinkImport'
import {
  REFERENCE_PLATFORMS,
  detectSharePlatform,
  SHARE_VIDEO_ENDPOINTS,
  type ReferenceEvidence,
  type ReferenceItem,
  REFERENCE_PLATFORM_FACTS,
  type ReferenceSearchResult,
} from '../../../electron/shared/contracts/referenceSearch'

/** 指标语义 token → 文案键。UI 只认 token，不认平台（见文件头约束②）。 */
const METRIC_KEY: Record<ReferenceEvidence['metric'], string | null> = {
  none: null,
  collect: 'assetLibrary.findReference.metricCollect',
  like: 'assetLibrary.findReference.metricLike',
  ctr: 'assetLibrary.findReference.metricCtr',
  hot: 'assetLibrary.findReference.metricHot',
}

export type FindReferencePanelProps = {
  projectId: string | null
  filters: ReferenceFilters
  onFiltersChange: (filters: ReferenceFilters) => void
  /**
   * 输入的是分享链接时的出口——直接复用既有「贴链接导入」那条路，
   * 不在本组件里另写一份解析/下载/落盘（P1：无并行版）。
   */
  onShareLink: (text: string) => void | Promise<void>
  /** 落成素材后回流刷新素材库。 */
  onImported: () => void
  /** 没配 key 时引导去设置。 */
  onNeedKey: () => void
  className?: string
}

export function FindReferencePanel({
  projectId,
  filters,
  onFiltersChange,
  onShareLink,
  onImported,
  onNeedKey,
  className,
}: FindReferencePanelProps): JSX.Element {
  const { t, i18n } = useTranslation()
  const { platform } = filters
  const [keyword, setKeyword] = React.useState('')
  const [countryDraft, setCountryDraft] = React.useState<string | null>(null)
  const englishId = React.useId()
  const countryCode = countryDraft ?? filters.countryCode
  const facts = REFERENCE_PLATFORM_FACTS[platform]
  const quote = (usd: number) => publicEstimateUsd({ unit: 'usd', usd }, i18n.language)
  const price = quote(facts.basePriceUsd)
  const term = keyword.trim()
  const isLink = /https?:\/\//i.test(term)
  const linkPlatform = isLink ? detectSharePlatform(term) : null
  const showAds = !isLink && facts.hasAdPerformance
  const needsEnglish = !isLink && facts.indexLanguage === 'en' && containsHan(term)
  const translationInput = useReferenceTranslation(needsEnglish ? term : '', projectId)
  const [english, , translation] = translationInput
  const translating = translation.phase === 'running'
  const effectiveKeyword = needsEnglish ? english.trim() : term
  const region = showAds ? regionName(countryCode, i18n.language) : undefined
  const disabledReason = !term ? t('assetLibrary.findReference.placeholder')
    : isLink && !linkPlatform ? t('assetLibrary.pasteLink.errUnsupported')
    : isLink && !projectId ? t('assetLibrary.findReference.needProject')
    : !getDesktopBridge()?.connector?.tikhub ? t('assetLibrary.findReference.desktopOnly')
    : needsEnglish && (!effectiveKeyword || containsHan(effectiveKeyword)) ? t('assetLibrary.findReference.englishHint')
    : showAds && !region ? t('assetLibrary.findReference.country') : null
  const [running, setRunning] = React.useState(false)
  const [result, setResult] = React.useState<ReferenceSearchResult | null>(null)
  const [addingId, setAddingId] = React.useState<string | null>(null)
  const [addedIds, setAddedIds] = React.useState<ReadonlySet<string>>(new Set())
  const inputRef = React.useRef<HTMLInputElement | null>(null)

  // A held Enter or a second event in the same render must not send a second paid request.
  const pending = React.useRef(false)
  const focusKeyword = () => {
    if (needsEnglish) document.getElementById(englishId)?.focus()
    else inputRef.current?.focus()
  }

  const platformName = t(`assetLibrary.findReference.platform.${platform}`)
  const runSearch = async (periodDays = filters.periodDays) => {
    if (pending.current || translating) return
    if (disabledReason) {
      if (needsEnglish && !english.trim()) focusKeyword()
      return
    }
    const bridge = getDesktopBridge()
    if (!bridge?.connector?.tikhub) return
    pending.current = true
    setRunning(true)
    setResult(null)
    try {
      if (isLink) {
        await onShareLink(term)
        return
      }
      if (showAds && periodDays !== filters.periodDays) onFiltersChange({ ...filters, periodDays })
      const next = await bridge.connector.tikhub.searchReferences({
        platform,
        keyword: term,
        ...(needsEnglish ? { effectiveKeyword } : {}),
        ...(showAds ? { countryCode, periodDays, ...(filters.objective ? { objective: filters.objective } : {}) } : {}),
      })
      setResult(next)
    } catch (error) {
      const kind = tikhubErrorKindOf(error)
      if (kind === 'missing-key') onNeedKey()
      toast(t(TIKHUB_ERROR_KEY[kind ?? 'bad-response']), 'error')
    } finally {
      pending.current = false
      setRunning(false)
    }
  }

  /**
   * 「加入素材库」不可用的原因（null = 可用）。
   *
   * §1.6 C1：**有目标守卫的控件必须 disabled + 说清为什么**。
   * 2026-09-08 真机走查抓到：这里原本是 `if (!projectId) return` 静默早退——
   * 点了按钮什么都不发生、没有 toast、没有控制台错误、按钮文案不变。
   * 用户唯一能得到的结论是「这软件坏了」。
   */
  const blockedReason = React.useMemo((): string | null => {
    if (!projectId) return t('assetLibrary.findReference.needProject')
    if (!getDesktopBridge()?.connector?.tikhub) return t('assetLibrary.findReference.desktopOnly')
    return null
  }, [projectId, t])

  const addToLibrary = async (item: ReferenceItem) => {
    const key = item.platform + ':' + item.id
    if (blockedReason || !projectId || pending.current || addedIds.has(key)) return
    const bridge = getDesktopBridge()
    if (!bridge?.connector?.tikhub) return
    pending.current = true
    setAddingId(item.id)
    try {
      await bridge.connector.tikhub.importReference({ projectId, platform: item.platform, itemId: item.id })
      setAddedIds((prev) => new Set(prev).add(key))
      toast(t('assetLibrary.findReference.added'), 'success')
      onImported()
    } catch (error) {
      const kind = tikhubErrorKindOf(error)
      toast(t(TIKHUB_ERROR_KEY[kind ?? 'bad-response']), 'error')
    } finally {
      pending.current = false
      setAddingId(null)
    }
  }

  const changeKeyword = (next: string) => {
    setKeyword(next)
    if (!next.trim() || /https?:\/\//i.test(next)) setResult(null)
  }

  const onEnter = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isConfirmEnter(event)) return
    event.preventDefault()
    void runSearch()
  }

  const draftChanged = result !== null && result.effectiveKeyword !== effectiveKeyword
  const canWiden = showAds && !draftChanged && filters.periodDays < 180
  const isEmptyResult = result !== null && result.items.length === 0

  return (
    <div className={cn('border-t border-nomi-line bg-nomi-bg', className)} data-find-reference-panel>
      <fieldset disabled={running || !!addingId} className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5 px-3 pt-2.5 pb-2" role="group"
          aria-label={t('assetLibrary.findReference.platformLabel')}>
          {REFERENCE_PLATFORMS.map((id) => (
            <button
              key={id}
              type="button"
              data-platform={id}
              data-active={id === platform}
              aria-pressed={id === platform}
              className={cn(
                'h-6 rounded-full border px-2.5 text-caption transition-[background,color,border-color] duration-nomi-fast ease-nomi-fast',
                id === platform
                  ? 'cursor-default border-transparent bg-nomi-accent-soft font-semibold text-nomi-accent'
                  : 'border-nomi-line bg-nomi-paper text-nomi-ink-60 hover:text-nomi-ink',
              )}
              disabled={id === platform}
              title={id === platform ? t('assetLibrary.findReference.currentPlatform') : undefined}
              onClick={() => {
                setResult(null)
                setCountryDraft(null)
                onFiltersChange({ ...filters, platform: id })
              }}
            >
              {t(`assetLibrary.findReference.platform.${id}`)}
            </button>
          ))}
          {!isLink && <span className="text-caption text-nomi-ink-60" data-reference-price>
            {t('assetLibrary.findReference.basePrice', { price })}
          </span>}
        </div>
        <div className="flex items-center gap-2 px-3 pb-2">
          <DesignSearchInput
            ref={inputRef}
            className="min-w-0 flex-1"
            value={keyword}
            onChange={changeKeyword}
            placeholder={t('assetLibrary.findReference.placeholder')}
            ariaLabel={t('assetLibrary.findReference.entry')}
            onKeyDown={onEnter}
          />
          <WorkbenchButton variant="primary" size="sm" loading={running} onClick={() => void runSearch()}
            disabled={translating || !!disabledReason} title={disabledReason || undefined}>
            {t(isLink ? 'assetLibrary.findReference.importLink' : 'assetLibrary.findReference.search')}
          </WorkbenchButton>
        </div>
        {isLink && (
          <div className="px-3 pb-2 text-caption text-nomi-ink-60" data-reference-link-price>
            {linkPlatform === 'douyin'
              ? t('assetLibrary.findReference.douyinImportPrice', {
                price: quote(SHARE_VIDEO_ENDPOINTS.douyinHighQuality.basePriceUsd),
                extra: quote(SHARE_VIDEO_ENDPOINTS.douyin.basePriceUsd),
              })
              : linkPlatform === 'tiktok'
                ? t('assetLibrary.findReference.tiktokImportPrice', { price: quote(SHARE_VIDEO_ENDPOINTS.tiktok.basePriceUsd) })
                : t('assetLibrary.pasteLink.errUnsupported')}
          </div>
        )}
        {needsEnglish && <ReferenceTranslationRow englishId={englishId} input={translationInput} onEnter={onEnter} focusEnglish={focusKeyword} />}
        {showAds && (
          <div className="flex flex-wrap items-center gap-1.5 px-3 pb-2">
            <DesignTextInput aria-label={t('assetLibrary.findReference.country')} data-reference-country
              size="xs" className="w-12" maxLength={2} placeholder={filters.countryCode} value={countryCode}
              error={!region} onChange={(event) => {
                const code = event.currentTarget.value.trim().toUpperCase()
                setResult(null)
                setCountryDraft(code)
                if (regionName(code, i18n.language)) onFiltersChange({ ...filters, countryCode: code })
              }} />
            <span className="max-w-24 truncate text-caption text-nomi-ink-60" title={region}>
              {region ?? t('assetLibrary.findReference.countryHint')}
            </span>
            <NomiSelect size="xs" ariaLabel={t('assetLibrary.findReference.objective')} value={String(filters.objective)}
              options={AD_OBJECTIVES.map((key, id) => ({ value: String(id), label: t(`assetLibrary.findReference.goals.${key}`) }))}
              onChange={(value) => { setResult(null); onFiltersChange({ ...filters, objective: Number(value) }) }} />
            <NomiSelect size="xs" ariaLabel={t('assetLibrary.findReference.time')} value={String(filters.periodDays)}
              options={AD_PERIODS.map((days) => ({ value: String(days), label: t('assetLibrary.findReference.days', { days }) }))}
              onChange={(value) => { setResult(null); onFiltersChange({ ...filters, periodDays: Number(value) }) }} />
          </div>
        )}
      </fieldset>

      {draftChanged && result && (
        <div className="px-3 pb-2 text-caption text-nomi-ink-60 break-words" data-reference-previous>
          {t('assetLibrary.findReference.previousTerm', { term: result.effectiveKeyword })}
        </div>
      )}

      {running ? (
        <div className="px-3 pb-3 text-caption text-nomi-ink-40" role="status">
          {t('assetLibrary.findReference.searching')}
        </div>
      ) : isEmptyResult ? (
        <div role="status">
          <DesignEmptyState
            density="inline"
            title={t('assetLibrary.findReference.noResultTitle')}
            description={t(canWiden ? 'assetLibrary.findReference.widenAdvice' : 'assetLibrary.findReference.noResultBody', { platform: platformName })}
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                <WorkbenchButton onClick={focusKeyword}>{t('assetLibrary.findReference.changeTerm')}</WorkbenchButton>
                {canWiden && (
                  <WorkbenchButton variant="primary" data-reference-widen disabled={translating} onClick={() => void runSearch(180)}>
                    {t('assetLibrary.findReference.widen', { price })}
                  </WorkbenchButton>
                )}
              </div>
            }
          />
        </div>
      ) : result ? (
        <div className="grid grid-cols-3 gap-2 px-3 pb-3">
          {result.items.map((item) => (
            <ReferenceCard
              key={item.id}
              item={item}
              added={addedIds.has(item.platform + ':' + item.id)}
              adding={addingId === item.id}
              blockedReason={blockedReason}
              onAdd={() => void addToLibrary(item)}
            />
          ))}
        </div>
      ) : (
        <div className="px-3 pb-3 text-micro text-nomi-ink-40">{t('assetLibrary.findReference.hint')}</div>
      )}

      {/* 诚实标注（D4：缺口明着标）——落进项目的参考素材 usageStatus 是 reference_only。 */}
      {result && result.items.length > 0 ? (
        <div className="px-3 pb-2.5 text-micro text-nomi-ink-30">{t('assetLibrary.findReference.referenceOnly')}</div>
      ) : null}
    </div>
  )
}

/** 一张参考卡。**不认识平台**——只按 evidence 顺序渲染。 */
function ReferenceCard({
  item,
  added,
  adding,
  blockedReason,
  onAdd,
}: {
  item: ReferenceItem
  added: boolean
  adding: boolean
  /** 非 null = 现在加不了，这句话就是原因（§1.6 C1：点不了必须说清为什么）。 */
  blockedReason: string | null
  onAdd: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const scale = item.evidence[0]
  const hot = item.evidence.find((e) => e.kind === 'hot')
  const second = item.evidence.filter((e) => e !== scale && e !== hot)[0]
  const label = (e: ReferenceEvidence): string => {
    const key = METRIC_KEY[e.metric]
    return key ? `${t(key)} ${e.value}`.trim() : e.value
  }

  return (
    <div className="relative overflow-hidden rounded-nomi border border-nomi-line bg-nomi-paper" data-ref-id={item.id}>
      <div className="relative grid aspect-[9/16] place-items-center bg-nomi-ink-10">
        {item.coverUrl ? (
          <img src={item.coverUrl} alt="" className="h-full w-full object-cover" loading="lazy" />
        ) : (
          <IconPhoto size={22} stroke={1.5} className="text-nomi-ink-30" />
        )}
        {scale ? (
          <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded-full bg-[var(--nomi-overlay-chip)] px-2 py-0.5 text-micro leading-none text-white">
            {label(scale)}
          </span>
        ) : null}
        {hot ? (
          <span className="absolute left-1.5 top-[26px] inline-flex items-center gap-1 rounded-full bg-[var(--nomi-warning)] px-1.5 py-0.5 text-micro leading-none text-white">
            <IconTrendingUp size={10} stroke={1.8} aria-hidden="true" />
            {t('assetLibrary.findReference.metricHot')}
          </span>
        ) : null}
        <span className="absolute bottom-1 right-1 rounded-nomi-sm bg-[var(--nomi-media-veil)] px-1.5 py-px text-micro text-white">
          {item.mediaKind === 'image' ? t('assetLibrary.findReference.imagePost') : item.durationLabel}
        </span>
      </div>
      <div className="line-clamp-2 px-1.5 pb-1 pt-1.5 text-micro leading-snug text-nomi-ink-60">{item.caption}</div>
      {second ? <div className="px-1.5 pb-1 text-micro text-nomi-ink-40">{label(second)}</div> : null}
      <div className="flex items-center gap-1 px-1.5 pb-1.5">
        <span title={blockedReason ?? undefined} style={{ display: 'contents' }}>
        <button
          type="button"
          disabled={added || adding || Boolean(blockedReason)}
          data-added={added}
          data-blocked={blockedReason ? 'true' : 'false'}
          className={cn(
            'inline-flex h-6 flex-1 items-center justify-center gap-1 rounded-nomi-sm text-micro font-medium',
            added
              ? 'cursor-default bg-nomi-ink-05 text-nomi-ink-40'
              : 'bg-nomi-ink text-nomi-paper hover:enabled:bg-nomi-accent disabled:opacity-60',
          )}
          onClick={onAdd}
        >
          {added ? t('assetLibrary.findReference.added') : (
            <>
              <IconPlus size={11} stroke={2} aria-hidden="true" />
              {t('assetLibrary.findReference.addToLibrary')}
            </>
          )}
        </button>
        </span>
        {item.pageUrl ? (
          <a
            href={item.pageUrl}
            target="_blank"
            rel="noreferrer"
            aria-label={t('assetLibrary.findReference.openOriginal')}
            title={t('assetLibrary.findReference.openOriginal')}
            className="grid size-6 place-items-center rounded-nomi-sm text-nomi-ink-40 hover:bg-nomi-ink-05 hover:text-nomi-ink"
          >
            <IconExternalLink size={12} stroke={1.7} aria-hidden="true" />
          </a>
        ) : null}
      </div>
    </div>
  )
}

function ReferenceTranslationRow({ englishId, input, onEnter, focusEnglish }: {
  englishId: string
  input: ReturnType<typeof useReferenceTranslation>
  onEnter: React.KeyboardEventHandler<HTMLInputElement>
  focusEnglish: () => void
}) {
  const { t } = useTranslation()
  const [english, changeEnglish, translation] = input
  const quoting = translation.phase === 'quoting'
  const translating = translation.phase === 'running'
  const deciding = quoting || translation.phase === 'ready' || translating
  // Only move focus on the user's action. The quote or translation may arrive after they moved elsewhere.
  const actOnWord = (action: () => void) => {
    focusEnglish()
    action()
  }
  const guardActivation = (event: React.KeyboardEvent) => {
    if (event.key === 'Enter' && !isConfirmEnter(event)) event.preventDefault()
    if (event.key === ' ' && (event.repeat || isPromptCompositionKey(event.nativeEvent))) event.preventDefault()
  }
  return (
    <>
      <div className="flex items-center gap-2 px-3 pb-2">
        <label className="shrink-0 text-caption text-nomi-ink-60" htmlFor={englishId}>
          {t('assetLibrary.findReference.english')}
        </label>
        <DesignTextInput id={englishId} size="xs" className="min-w-0 flex-1" data-reference-english
          placeholder={t('assetLibrary.findReference.englishHint')}
          value={english} onChange={(event) => changeEnglish(event.currentTarget.value)} onKeyDown={onEnter} />
        {!deciding && !english.trim() && (
          <WorkbenchButton size="sm" variant="text" className="min-h-7 shrink-0 px-3" data-reference-translate
            onKeyDown={guardActivation} onClick={() => actOnWord(translation.prepare)}>
            {t('assetLibrary.findReference.translatePreview')}
          </WorkbenchButton>
        )}
      </div>
      {deciding && (
        <div className="flex flex-wrap items-center gap-1.5 px-3 pb-2 text-caption text-nomi-ink-60" onKeyDownCapture={guardActivation}>
          {!quoting && (
            <span className="min-w-40 flex-1 basis-40 break-words" aria-live="polite" data-reference-translation-price>
              {t('assetLibrary.findReference.translateQuote', { model: translation.model, price: translation.price })}
            </span>
          )}
          <DecisionBar inline size="sm"
            cancelLabel={t(translating ? 'assetLibrary.findReference.translateStop' : 'assetLibrary.findReference.translateCancel')}
            cancelProps={{ 'data-reference-translate-cancel': 'true' }}
            onCancel={() => actOnWord(translation.cancel)}
            primaryLabel={t('assetLibrary.findReference.translateConfirm')}
            primaryProps={{ 'data-reference-translate': 'true' }}
            primaryLoading={quoting || translating}
            primaryDisabled={!translation.model || !translation.price}
            onPrimary={event => { if (event.detail <= 1) actOnWord(translation.translate) }}
          />
        </div>
      )}
      {translation.reason && (
        <div role="status" className="px-3 pb-2 text-caption text-nomi-ink-60">
          {t(({
            project: 'assetLibrary.findReference.translateReason.project',
            model: 'assetLibrary.findReference.translateReason.model',
            price: 'assetLibrary.findReference.translateReason.price',
            changed: 'assetLibrary.findReference.translateReason.changed',
            failed: 'assetLibrary.findReference.translateReason.failed',
            uncertain: 'assetLibrary.findReference.translateReason.uncertain',
          } as const)[translation.reason])}
        </div>
      )}
    </>
  )
}
