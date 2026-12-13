import React, { type JSX } from 'react'
import { getDesktopBridge } from './desktop/bridge'
import { applyPushedCatalogSnapshot, notifyModelOptionsRefresh } from './config/modelCatalogCache'
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { NomiLoadingMark } from './design'
import { buildStudioUrl } from './utils/appRoutes'
import { getAppRoutePath } from './utils/routes'
import { lazyWithChunkBoundary } from './ui/chunkBoundary'
import { useTranslation } from 'react-i18next'
import { useIntegrationSelfCheckNotice } from './workbench/capability/useIntegrationSelfCheckNotice'
import { notifySkillLibraryChanged } from './workbench/skillLibrary/skillLibraryChanged'

const NomiStudioApp = lazyWithChunkBoundary('i18n:router.mainInterface', () => import('./workbench/NomiStudioApp'))

function RedirectToStudio(): JSX.Element {
  const location = useLocation()
  return <Navigate to={`${buildStudioUrl()}${location.search || ''}`} replace />
}

function RouteLoading(): JSX.Element {
  const { t } = useTranslation()
  return (
    <div
      className="grid h-screen w-screen place-items-center bg-nomi-bg text-nomi-ink font-nomi-sans"
      aria-label={t('router.loading')}
    >
      {/* pending 规范 #1:统一品牌 spinner,杀自写 CSS 圆环 */}
      <NomiLoadingMark size={28} label={t('router.loading')} />
    </div>
  )
}

export default function NomiRouterApp(): JSX.Element {
  // 接入等人确认时给一条看得见的提示。挂在路由根上而不是设置对话框里，是因为它要解决的
  // 恰恰是「用户没打开设置页就看不见」这件事。
  useIntegrationSelfCheckNotice()
  React.useEffect(() => {
    const refresh = (): void => notifyModelOptionsRefresh('all')
    // External Playwright walks may dispatch the DOM event directly; route into the single catalog store.
    window.addEventListener('nomi-model-catalog-changed', refresh, true)
    const unsubscribe = getDesktopBridge()?.modelCatalog.onChanged?.((snapshot) => {
      if (applyPushedCatalogSnapshot(snapshot) === 'invalid_payload') {
        notifyModelOptionsRefresh('all')
      }
    })
    // 技能盘同理：**唯一的派发点在主进程**（写盘那一层），渲染层只负责把它接进本地总线。
    // 这样三个写入者（面板导入、拖拽、Agent 的 author_skill）不必各自记得喊一声。
    const unsubscribeSkills = getDesktopBridge()?.skill.onChanged?.(() => notifySkillLibraryChanged())
    return () => {
      unsubscribe?.(); unsubscribeSkills?.()
      window.removeEventListener('nomi-model-catalog-changed', refresh, true)
    }
  }, [])
  return (
    <HashRouter>
      <Routes>
        <Route
          path={getAppRoutePath('NomiStudioApp')}
          element={(
            <React.Suspense fallback={<RouteLoading />}>
              <NomiStudioApp />
            </React.Suspense>
          )}
        />
        <Route path={getAppRoutePath('RedirectToStudio', '/')} element={<RedirectToStudio />} />
        <Route path={getAppRoutePath('RedirectToStudio', '/workspace/*')} element={<RedirectToStudio />} />
        <Route path={getAppRoutePath('RedirectToStudio', '*')} element={<RedirectToStudio />} />
      </Routes>
    </HashRouter>
  )
}
