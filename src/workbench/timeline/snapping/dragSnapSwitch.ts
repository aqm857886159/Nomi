// 「这一下拖动吸不吸附」唯一一份：磁铁开关说了算，按住临时键（Mac ⌘ / Windows Ctrl）取反。
// 按下那一刻这个键还是加选，所以按下时就按着的要先松开过一次才算数。
import { isMacPlatform } from '../../../design/platformShortcut'
import { useWorkbenchStore } from '../../workbenchStore'

type KeyState = { metaKey: boolean; ctrlKey: boolean }

export function createDragSnapSwitch(press: KeyState): (now: KeyState) => boolean {
  const held = (event: KeyState) => Boolean(isMacPlatform(navigator.platform) ? event.metaKey : event.ctrlKey)
  let armed = !held(press)
  return (now) => {
    if (!held(now)) armed = true
    return useWorkbenchStore.getState().timelineSnapEnabled !== (armed && held(now))
  }
}
