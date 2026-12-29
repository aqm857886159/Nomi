import React, { type JSX } from 'react'
import { acceptAttrForSurface } from '../../../../electron/shared/contracts/mediaImportPolicy'

/**
 * 「挑本地文件」的共享小钩子：左缘「导入」钮与右键菜单「导入 · 文件…」用的是**同一个**受控
 * `<input type="file">` 形态与同一套过滤，只是落点不同。选完交给调用方决定落在哪一点。
 */
export function useLocalFilePicker(onFiles: (files: File[]) => void, multiple = true): { input: JSX.Element; open: () => void } {
  const ref = React.useRef<HTMLInputElement>(null)
  const open = React.useCallback(() => {
    ref.current?.click()
  }, [])
  const input = (
    <input
      ref={ref}
      type="file"
      multiple={multiple}
      // 由媒体导入单一 owner（mediaImportPolicy 的 generation-canvas 面）派生：画布只承载图片 / 视频，
      // 音频的家是素材库 → 时间轴；通配 + 显式扩展名同源下发，避免 macOS 灰掉合法格式。
      accept={acceptAttrForSurface('generation-canvas')}
      className="hidden"
      aria-hidden="true"
      tabIndex={-1}
      onChange={(event) => {
        // 不在这里筛：选中了却落不下的（音频在画布上没有节点可落）必须由导入那条路报出理由。
        // 此前这里先筛一遍、筛空就什么都不做——用户选完一个 mp3，界面一个字都没有（实测静默）。
        const files = Array.from(event.currentTarget.files || [])
        event.currentTarget.value = ''
        if (files.length) onFiles(files)
      }}
    />
  )
  return { input, open }
}
