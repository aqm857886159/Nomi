import assert from 'node:assert/strict'

// 由 page.evaluateHandle 在真实渲染页安装。只在四个折返点检查按钮，不在 120 步里逐步往返 CDP。
export function observeCreationToolbar() {
  const bar = document.querySelector('.workbench-creation .workbench-editor-toolbar')
  const grip = document.querySelector('.workbench-creation [data-assistant-resize]')
  if (!bar || !grip) throw new Error('创作页没有工具条或停靠手柄')
  const writing = Boolean(bar.querySelector('[data-writing-style]'))
  if (!writing && !bar.querySelector('[data-overflow-item]')) throw new Error('找不到写作工具或旧分组工具')
  const box = grip.getBoundingClientRect()
  const handle = { x: box.left + box.width / 2, y: box.top + box.height / 2 }
  if (!grip.contains(document.elementFromPoint(handle.x, handle.y))) throw new Error('停靠手柄中心被遮住')
  const start = Number(grip.getAttribute('aria-valuenow'))
  const initial = bar.getBoundingClientRect().width
  const route = []
  const controls = {
    style: '[data-writing-style]',
    ...(bar.querySelector('[data-writing-outline]') ? { outline: '[data-writing-outline]' } : {}),
    undo: '[data-rich-text-action="undo"]',
    redo: '[data-rich-text-action="redo"]',
    more: '[data-overflow-trigger]',
    split: '[data-document-storyboard]',
  }
  function capture() {
    const rect = bar.getBoundingClientRect()
    const state = { width: rect.width, edge: grip.getBoundingClientRect().x, buttons: {} }
    if (writing) {
      for (const [key, selector] of Object.entries(controls)) {
        const el = bar.querySelector(selector)
        if (!el) continue
        const b = el.getBoundingClientRect()
        const x = b.left + b.width / 2
        const y = b.top + b.height / 2
        const target = document.elementFromPoint(x, y)
        const visible = el.checkVisibility({ visibilityProperty: true, opacityProperty: true })
          && b.width > 0 && b.height > 0 && b.left >= rect.left && b.right <= rect.right && b.top >= rect.top && b.bottom <= rect.bottom
        const hit = el.contains(target) || (el.disabled && el.parentElement === target && target.tagName === 'SPAN')
        state.buttons[key] = { x, y, w: b.width, visible, hit, disabled: el.disabled, text: Boolean(el.innerText.trim()) }
      }
    }
    route.push(state)
  }

  // 旧版保留原来的分组隐显计数。新版固定的更多菜单没有 overflow item，单量真正让位的右端按钮。
  const count = () => bar.querySelectorAll('[data-overflow-item][data-overflowing]').length
  const hidden = { changes: 0, last: count(), min: count(), max: count() }
  const groups = new MutationObserver(() => {
    const next = count()
    if (next === hidden.last) return
    hidden.changes += 1
    hidden.last = next
    hidden.min = Math.min(hidden.min, next)
    hidden.max = Math.max(hidden.max, next)
  })
  capture()
  if (!writing) groups.observe(bar, { attributes: true, attributeFilter: ['data-overflowing'], subtree: true, childList: true })
  const resize = new ResizeObserver(([entry]) => {
    // 缩到 1280 后，手柄的 aria-valuemax 会随拖动重新计算。不要沿用上次渲染的宽屏上限。
    const end = Number(grip.getAttribute('aria-valuemax'))
    const expected = route.length % 2 ? end : start
    if (route.length >= 5 || end <= start || Number(grip.getAttribute('aria-valuenow')) !== expected) return
    // 鼠标坐标和面板宽度会取整。未走到实际宽度、或只改了 aria，都不计入。
    if (Math.abs(entry.borderBoxSize[0].inlineSize - (initial + start - expected)) <= 1) capture()
  })
  resize.observe(bar, { box: 'border-box' })
  return {
    handle,
    stop() {
      groups.disconnect()
      resize.disconnect()
      return { writing, route, keys: Object.keys(controls), hidden }
    },
  }
}

export function assertToolbarMotion({ writing, route, keys, hidden }) {
  assert.equal(route.length, 5, '停靠栏必须走过完整的宽→窄→宽→窄→宽')
  const initial = route[0]
  for (const [index, { width, edge, buttons }] of route.entries()) {
    const delta = initial.width - width
    assert(index % 2 ? delta > 1 : Math.abs(delta) <= 1, '工具条没有跟随实际拖动收窄或复原')
    assert(Math.abs(initial.edge - edge - delta) <= 1, '手柄与工具条宽度变化不一致')
    if (!writing) continue
    let right = -Infinity
    for (const key of keys) {
      const button = buttons[key]
      assert(button?.visible && button.hit, key + ' 不可见、越界或中心被遮挡')
      assert(button.x - button.w / 2 >= right, key + ' 与前一个按钮重叠')
      right = button.x + button.w / 2
      if (key !== 'undo' && key !== 'redo') assert(!button.disabled, key + ' 不可用')
      // 1280 停靠下仍放得下文字，不能把藏字留槽当成收放成功。
      if (['style', 'outline', 'split'].includes(key)) assert(button.text, key + ' 的文字异常消失')
    }
    assert(Math.abs(initial.buttons.style.x - buttons.style.x) <= 1, '左端样式入口漂移')
    for (const key of ['undo', 'redo', 'more', 'split']) {
      assert(Math.abs(initial.buttons[key].x - buttons[key].x - delta) <= 1, key + ' 没有贴合工具条右端')
    }
  }
  if (!writing) assert(hidden.changes >= 4 && hidden.min !== hidden.max, '旧版分组格式项未反复收放')
}
