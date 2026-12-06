import React, { useState } from 'react'
import { IconDots, IconRefresh } from '@tabler/icons-react'
import { DesignButton, DesignEmptyState, IconActionButton, ICON_TIERS, WorkbenchMenu } from '../../../../design'
import { zhSettings, enSettings } from '../../../../i18n/locales/settings'
import { Action, Group, Row } from './Layout'
import { useOptions } from './optionsContext'
import { Bar, Choose, Fold, Intent, LinkRow, Logo, LONG_MODEL, MODEL_NAME, Search } from './ModelsKit'
import { ConnectionPages } from './ModelsConnections'
import { EditorPages } from './ModelsEditors'

function Account() {
  const { t, en, scenario, option, go } = useOptions()
  const c = (en ? enSettings : zhSettings).modelsHome
  const [refreshed, setRefreshed] = useState(false)
  const unavailable = scenario === 'error' && !refreshed
  const menu = [
    [c.replaceKey, 'vendor:apimart:key'],
    [c.address, 'vendor:apimart:address'],
    [c.manage, 'vendor:apimart'],
    [c.disconnect, 'disconnect'],
  ]
  const stats = [
    {
      title: c.balance,
      value: unavailable ? c.unavailable : t('12,480 积分', '12,480 credits'),
      hint: unavailable ? '—' : '≈ $1,248.00',
      action: unavailable ? (
        <Action onClick={() => setRefreshed(true)}>{c.retry}</Action>
      ) : (
        <Intent detail="apimart.ai/billing">{c.topup}</Intent>
      ),
    },
    { title: c.quota, value: c.unlimited, hint: c.bound },
    {
      title: c.week,
      value: t('1,260 积分', '1,260 credits'),
      hint: t('41 次', '41 runs'),
      action: <Action onClick={() => go('usage', c.usageTitle)}>{c.usageTitle}</Action>,
    },
  ]
  return (
    <section data-model-account={option} className="rounded-nomi border border-nomi-line bg-nomi-paper">
      <header className="flex items-center gap-3 border-b border-nomi-line px-3 py-2">
        <Logo id="apimart" />
        <div className="min-w-0 flex-1">
          <strong className="text-body">APIMart</strong>
          <span className="ml-2 inline-block rounded-pill bg-nomi-success-soft px-2 text-caption text-nomi-success-ink">
            {c.connected}
          </span>
          <p className="mt-1 text-caption text-nomi-ink-60">sk-•••• 9a2f · {c.keychain}</p>
        </div>
        <IconActionButton
          size={28}
          className="!size-7"
          aria-label={c.refresh}
          title={c.refresh}
          onClick={() => setRefreshed(true)}
          icon={<IconRefresh {...ICON_TIERS.tool} />}
        />
        <WorkbenchMenu
          align="end"
          ariaLabel={c.more}
          trigger={
            <IconActionButton
              size={28}
              className="!size-7"
              aria-label={c.more}
              title={c.more}
              icon={<IconDots {...ICON_TIERS.tool} />}
            />
          }
          items={menu.map(([label, page]) => ({
            id: page,
            label,
            danger: page === 'disconnect',
            onSelect: () => go(page, label),
          }))}
        />
      </header>
      {option === 'B' ? (
        stats.map((s) => (
          <Row key={s.title} label={s.title} hint={s.hint}>
            <strong className="text-body-sm">{s.value}</strong>
            {s.action}
          </Row>
        ))
      ) : option === 'C' ? (
        <>
          <Row label={c.balance} hint={stats[0].hint}>
            <strong className="text-body">{stats[0].value}</strong>
            {stats[0].action}
          </Row>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-3 border-t border-nomi-line px-3 py-2 text-caption text-nomi-ink-60">
            <div className="min-w-0">
              <p>
                {c.quota} · {c.unlimited}
              </p>
              <p>{c.bound}</p>
            </div>
            <div className="min-w-0 space-y-1">
              <p>
                {c.week} · {stats[2].value}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <span>{stats[2].hint}</span>
                {stats[2].action}
              </div>
            </div>
          </div>
        </>
      ) : (
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,7rem),1fr))] gap-3 p-3">
          {stats.map((s) => (
            <div key={s.title} className="min-w-0 space-y-1">
              <dt className="text-caption text-nomi-ink-60">{s.title}</dt>
              <dd className="text-body font-semibold">{s.value}</dd>
              <dd className="text-caption text-nomi-ink-60">{s.hint}</dd>
              {s.action}
            </div>
          ))}
        </dl>
      )}
      {refreshed && (
        <p role="status" className="px-3 pb-2 text-caption text-nomi-ink-60">
          {t('已刷新', 'Refreshed')}
        </p>
      )}
    </section>
  )
}
function ModelsHome() {
  const { en, scenario, go, t, tabTo } = useOptions()
  const c = (en ? enSettings : zhSettings).modelsHome
  const [query, setQuery] = useState('')
  const [notice, setNotice] = useState(true)
  const [stopped, setStopped] = useState(false)
  const empty = scenario === 'empty'
  const names = [
    { name: MODEL_NAME, route: 'vendor:apimart', vendor: 'APIMart' },
    { name: scenario === 'long' ? LONG_MODEL : 'Seedance 2.5', route: 'vendor:apimart', vendor: 'APIMart' },
    { name: 'Kling O1', route: 'vendor:kie', vendor: 'KIE' },
  ]
  const matches = names.filter((n) => (n.name + n.vendor).toLowerCase().includes(query.trim().toLowerCase()))
  const assistantLabel = t('让 AI 编程助手替你配置', 'Set up with an AI coding assistant')
  if (scenario === 'loading')
    return (
      <div className="flex justify-center p-6">
        <DesignButton size="xs" loading aria-label={t('读取模型目录', 'Loading model catalog')}>
          {t('读取模型目录', 'Loading model catalog')}
        </DesignButton>
      </div>
    )
  return (
    <>
      {!query.trim() &&
        (empty ? (
          <DesignEmptyState
            density="inline"
            className="rounded-nomi border border-nomi-line !py-4"
            icon={<Logo id="apimart" />}
            title={t('还没连接模型平台', 'No model platforms connected')}
            description={c.intro}
            action={
              <Action primary onClick={() => go('connect', t('连接 APIMart', 'Connect APIMart'))}>
                {t('连接 APIMart', 'Connect APIMart')}
              </Action>
            }
          />
        ) : (
          <Account />
        ))}
      {!empty && <Search query={query} set={setQuery} label={c.searchPlaceholder} />}
      {query.trim() &&
        (matches.length ? (
          <Group title={t('搜索结果', 'Search results')}>
            {matches.map((n) => (
              <LinkRow key={n.name} page={n.route} label={n.name} hint={n.vendor} />
            ))}
          </Group>
        ) : (
          <DesignEmptyState
            density="inline"
            title={t('没有匹配的平台或模型', 'No matching platform or model')}
            action={<Action onClick={() => setQuery('')}>{t('清空搜索', 'Clear search')}</Action>}
          />
        ))}
      {(scenario === 'error' || scenario === 'long') && !stopped && (
        <Group title={t('适配任务', 'Adapter tasks')}>
          <LinkRow
            page="verify"
            title={t('适配进度', 'Adapter progress')}
            label={scenario === 'long' ? LONG_MODEL : MODEL_NAME}
            hint={t(
              '服务商没有返回可用的模型目录。检查连接地址，或手动填写模型 ID。',
              'The provider returned no usable catalog. Check the connection address or enter the model ID manually.',
            )}
          />
          <Bar>
            <Action onClick={() => setStopped(true)}>{t('停止任务', 'Stop task')}</Action>
          </Bar>
        </Group>
      )}
      <Group title={c.others}>
        <Fold label={assistantLabel}>
          <Choose
            label={t('选择助手', 'Choose assistant')}
            items={['Claude Code', 'Codex', 'WorkBuddy', t('其他', 'Other')]}
          />
          <Row label={t('助手连接', 'Assistant connection')}>
            <Action onClick={() => tabTo('automation')}>{t('去接入', 'Connect')}</Action>
          </Row>
          <Bar>
            <Intent primary>{t('复制接入指令', 'Copy setup instructions')}</Intent>
          </Bar>
          <Fold label={t('预览发送内容', 'Preview instructions')}>
            <p className="text-caption">nomi-add-model · SKILL.md · MCP</p>
          </Fold>
          <p className="text-caption text-nomi-ink-60">
            {t('其他客户端可以手动配置 MCP。', 'Other clients can configure MCP manually.')}
          </p>
        </Fold>
        <LinkRow page="ways" label={c.waysTitle} hint={c.waysHint} />
      </Group>
      {!empty && !query.trim() && (
        <Group title={c.legacy}>
          {notice && (
            <Row label={c.banner}>
              <Action onClick={() => setNotice(false)}>{c.dismiss}</Action>
            </Row>
          )}
          <LinkRow page="vendor:kie" brand="kie" label="KIE" hint={c.kie} />
        </Group>
      )}
    </>
  )
}

export function Models() {
  const { page } = useOptions()
  if (page === 'home') return <ModelsHome />
  if (
    ['script', 'capability', 'mode', 'workflow', 'verify', 'selfcheck', 'picker', 'model', 'custom', 'usage'].includes(
      page.split(':')[0],
    )
  )
    return <EditorPages key={page} />
  return <ConnectionPages key={page} />
}
