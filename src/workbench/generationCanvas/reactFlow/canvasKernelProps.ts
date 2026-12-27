// React Flow 内核的两颗「交给宿主」的开关：内核报错往哪写（onError）、内核自带的读屏文案说什么语言（ariaLabelConfig）。
// 登记见 docs/engineering/framework-boundaries.json → xyflow-react → ReactFlowProps.onError / ariaLabelConfig（derived）。
//
// onError：内核默认是 createDevWarn（@xyflow/system dist/index.js），只在 NODE_ENV=development 时 console.warn——
// 打包后的正式版里内核报错（缺节点类型、连线找不到把手、拖了未初始化的节点……）一条都不留。这里交给渲染层日志的
// 唯一主人 src/desktop/rendererLog.ts（概念 diagnostics.renderer-failure-log），主进程落盘、跟反馈一起带走。
// 内核码和原文走标量字段 kernelCode / detail：主进程的 redact 会抹掉 message / text / name 这类字段名，错误原文只留指纹。
//
// ariaLabelConfig：内核默认英文（defaultAriaLabelConfig）。文案的家是画布文案 generationCommon.canvas.aria.kernel.*，
// 这里只做「内核的键 → 我们的键」一张表；返回完整的 AriaLabelConfig（不是 Partial），上游加键时类型检查当场红。
import React from 'react'
import { useTranslation } from 'react-i18next'
import type { AriaLabelConfig, OnError } from '@xyflow/react'
import { logRendererWarn } from '../../../desktop/rendererLog'

/** 同一条内核报错一个会话只记一次：有些报错跟着每帧重渲走（例如连线找不到把手），不去重会在拖动时刷满日志。 */
const KERNEL_ERROR_LOG_LIMIT = 50
const reportedKernelErrors = new Set<string>()

/** 稳定引用（模块级），传给 <ReactFlow onError> 不会让内核 store 每次重渲都更新。 */
export const reportCanvasKernelError: OnError = (code, message) => {
  const key = `${code}\u0000${message}`
  if (reportedKernelErrors.has(key) || reportedKernelErrors.size >= KERNEL_ERROR_LOG_LIMIT) return
  reportedKernelErrors.add(key)
  logRendererWarn('canvas-kernel-error', { kernelCode: code, detail: message })
}

/** 测试用：清空去重表。 @internal 只给测试用 */
export function resetCanvasKernelErrorLogForTest(): void {
  reportedKernelErrors.clear()
}

type MoveDirection = 'up' | 'down' | 'left' | 'right'

/** 内核自带的读屏文案，跟着界面语言走。 */
export function useCanvasKernelAriaLabels(): AriaLabelConfig {
  const { t, i18n } = useTranslation()
  const lng = i18n.language
  return React.useMemo<AriaLabelConfig>(() => {
    // 每个 t 都显式带 lng：切语言时 lng 变、整张表重算；同一语言下引用稳定，内核 store 不跟着重写。
    const directions: Record<MoveDirection, string> = {
      up: t('generationCommon.canvas.aria.kernel.directions.up', { lng }),
      down: t('generationCommon.canvas.aria.kernel.directions.down', { lng }),
      left: t('generationCommon.canvas.aria.kernel.directions.left', { lng }),
      right: t('generationCommon.canvas.aria.kernel.directions.right', { lng }),
    }
    return {
      'node.a11yDescription.default': t('generationCommon.canvas.aria.kernel.nodeDescription', { lng }),
      'node.a11yDescription.keyboardDisabled': t('generationCommon.canvas.aria.kernel.nodeDescriptionKeyboardDisabled', { lng }),
      'node.a11yDescription.ariaLiveMessage': ({ direction, x, y }) =>
        t('generationCommon.canvas.aria.kernel.nodeMoved', { lng, direction: directions[direction as MoveDirection] ?? direction, x, y }),
      'edge.a11yDescription.default': t('generationCommon.canvas.aria.kernel.edgeDescription', { lng }),
      'controls.ariaLabel': t('generationCommon.canvas.aria.kernel.controls', { lng }),
      'controls.zoomIn.ariaLabel': t('generationCommon.canvas.aria.kernel.zoomIn', { lng }),
      'controls.zoomOut.ariaLabel': t('generationCommon.canvas.aria.kernel.zoomOut', { lng }),
      'controls.fitView.ariaLabel': t('generationCommon.canvas.aria.kernel.fitView', { lng }),
      'controls.interactive.ariaLabel': t('generationCommon.canvas.aria.kernel.interactive', { lng }),
      'minimap.ariaLabel': t('generationCommon.canvas.aria.kernel.minimap', { lng }),
      'handle.ariaLabel': t('generationCommon.canvas.aria.kernel.handle', { lng }),
    }
  }, [t, lng])
}
