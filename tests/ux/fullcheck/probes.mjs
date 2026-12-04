// 探查器用的只读页面探针：全是交给 `ui.mjs read` 的表达式串，只量 DOM、不改状态、不派事件、不碰 store。
//
//   ENRICH_EXPR      当前屏所有可交互元素的细节（补 snap：snap 只给 标签 / 文字 / aria / 坐标，最多 140 个，
//                    不给禁用、按下、data-* 钩子、是不是被盖住）。按 snap 同一口径取元素和文字，对得上。
//   DIGEST_EXPR      一屏的 DOM 摘要：可见文字指纹、弹层、交互状态指纹、焦点、当前页签——点前点后各取一份做差。
//   feelExpr()       _feel.mjs 的版面检测（出窗 / 重叠 / 截断 / 遮挡…）原样搬进 read：取它交给 evaluate 的那只函数，不另写一份检测。
import { scanFeel } from '../_feel.mjs'

/** snap 的取元素口径（ui-driver.mjs 的 snap）+ 它漏掉的几种可交互角色。 */
export const SNAP_SELECTOR = 'button,a,[role="button"],[role="tab"],[role="option"],[role="menuitem"],input,select,textarea,[contenteditable="true"]'
export const EXTRA_SELECTOR = '[role="menuitemcheckbox"],[role="menuitemradio"],[role="switch"],[role="checkbox"],[role="radio"],[role="combobox"],[role="slider"],[role="treeitem"],[role="link"]'
export const LAYER_SELECTOR = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[role="tooltip"],[aria-modal="true"],[data-nomi-select-dropdown]'

export const ENRICH_EXPR = `(() => {
  const SNAP = ${JSON.stringify(SNAP_SELECTOR)};
  const EXTRA = ${JSON.stringify(EXTRA_SELECTOR)};
  const all = [...document.querySelectorAll(SNAP + ',' + EXTRA)];
  const out = [];
  for (const e of all) {
    const r = e.getBoundingClientRect();
    if (r.width < 3 || r.height < 3 || r.bottom < 0 || r.top > innerHeight) continue;
    const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
    const inX = cx >= 0 && cx <= innerWidth;
    const hit = inX ? document.elementFromPoint(cx, cy) : null;
    const topmost = !!hit && (hit === e || e.contains(hit));
    const describe = (el) => el ? (el.tagName.toLowerCase() + (el.getAttribute('aria-label') ? '[' + el.getAttribute('aria-label').slice(0, 40) + ']' : '') + (el.id ? '#' + el.id : '') + ' ' + String(el.className && el.className.baseVal !== undefined ? el.className.baseVal : (el.className || '')).slice(0, 60)) : null;
    const data = {};
    for (const a of e.attributes) if (a.name.startsWith('data-')) data[a.name] = a.value.slice(0, 60);
    const style = getComputedStyle(e);
    out.push({
      tag: e.tagName.toLowerCase(),
      text: (e.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 48),
      aria: e.getAttribute('aria-label') || '',
      ph: e.getAttribute('placeholder') || '',
      x: Math.round(cx), y: Math.round(cy),
      rect: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)],
      inSnapSelector: e.matches(SNAP),
      role: e.getAttribute('role') || '',
      type: e.getAttribute('type') || '',
      title: e.getAttribute('title') || '',
      disabled: e.disabled === true || e.getAttribute('aria-disabled') === 'true',
      pressed: e.getAttribute('aria-pressed'),
      expanded: e.getAttribute('aria-expanded'),
      selected: e.getAttribute('aria-selected'),
      checked: e.getAttribute('aria-checked'),
      current: e.getAttribute('aria-current'),
      hasPopup: e.getAttribute('aria-haspopup'),
      href: e.tagName === 'A' ? (e.getAttribute('href') || '') : '',
      editable: e.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.tagName),
      hasIcon: !!e.querySelector('svg,img'),
      hidden: style.visibility === 'hidden' || Number(style.opacity) < 0.05,
      offscreenX: !inX,
      topmost,
      coveredBy: topmost || !inX ? null : describe(hit),
      data,
    });
  }
  // 只靠 cursor:pointer 能点、却没有任何可交互角色的元素（snap 看不见它们，读屏也读不出是按钮）：只记，不点。
  const ALL = SNAP + ',' + EXTRA;
  const pointerOnly = [];
  for (const el of document.querySelectorAll('body *')) {
    if (pointerOnly.length >= 60) break;
    if (el.matches(ALL) || el.closest(ALL)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
    if (getComputedStyle(el).cursor !== 'pointer') continue;
    if (el.parentElement && getComputedStyle(el.parentElement).cursor === 'pointer' && !el.parentElement.matches(ALL)) continue;
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    if (!hit || !(hit === el || el.contains(hit))) continue;
    const data = {};
    for (const a of el.attributes) if (a.name.startsWith('data-')) data[a.name] = a.value.slice(0, 60);
    pointerOnly.push({ tag: el.tagName.toLowerCase(), text: (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 48), aria: el.getAttribute('aria-label') || '', x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), rect: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)], data });
  }
  return { vw: innerWidth, vh: innerHeight, items: out, pointerOnly };
})()`

export const DIGEST_EXPR = `(() => {
  const LAYERS = ${JSON.stringify(LAYER_SELECTOR)};
  const fnv = (s) => { let x = 2166136261; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); } return (x >>> 0).toString(36); };
  // 悬停提示（Radix：外壳 data-radix-popper-content-wrapper 里有一个 role=tooltip）不算「点了有反应」：点一下它本来就会收起。
  const tipRoots = [...document.querySelectorAll('[role="tooltip"]')].map((t) => t.closest('[data-radix-popper-content-wrapper]') || t);
  const inTip = (el) => tipRoots.some((root) => root.contains(el));
  const vis = (el) => { const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1 || r.bottom < 0 || r.top > innerHeight) return false; const s = getComputedStyle(el); return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.01; };
  // restText = 去掉一点就收的浮层（菜单 / 下拉 / 提示 / 吐司）里的字：判「撤销后回没回到点前」用——
  // 点前开着父菜单、撤销后菜单已收，不该算没恢复（2026-12-05 正式试跑：时间轴右键菜单里的删除全判成「撤销没恢复」）。
  const transientRoots = [...document.querySelectorAll('[role="menu"],[role="listbox"],[role="tooltip"],[role="status"],[role="alert"],[aria-live],[data-nomi-select-dropdown]')];
  const inTransient = (el) => transientRoots.some((root) => root.contains(el));
  let text = '', restText = '', runs = 0;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = walker.nextNode())) {
    const t = n.textContent.replace(/\\s+/g, ' ').trim();
    if (!t || !n.parentElement || inTip(n.parentElement) || !vis(n.parentElement)) continue;
    text += t + '|'; runs++;
    if (!inTransient(n.parentElement)) restText += t + '|';
  }
  const layers = [...document.querySelectorAll(LAYERS)].filter((el) => !inTip(el) && vis(el)).map((el) => {
    const r = el.getBoundingClientRect();
    return { role: el.getAttribute('role') || el.tagName.toLowerCase(), label: (el.getAttribute('aria-label') || '').slice(0, 40), rect: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)], outOfWindow: r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1 };
  });
  const stateEls = [...document.querySelectorAll('[aria-expanded],[aria-pressed],[aria-checked],[aria-selected],[aria-current],input,textarea,select,[contenteditable="true"]')].filter(vis);
  const states = stateEls.map((el) => [el.tagName, el.getAttribute('aria-label') || '', el.getAttribute('aria-expanded'), el.getAttribute('aria-pressed'), el.getAttribute('aria-checked'), el.getAttribute('aria-selected'), el.getAttribute('aria-current'), 'value' in el ? String(el.value).slice(0, 80) : '', el.isContentEditable ? (el.textContent || '').slice(0, 80) : ''].join(',')).join(';');
  const expanded = stateEls.filter((el) => el.getAttribute('aria-expanded') === 'true').length;
  const visibleCount = [...document.querySelectorAll('body *')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom >= 0 && r.top <= innerHeight && !inTip(el); }).length;
  const tips = tipRoots.map((el) => { const r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]; }).filter((r) => r[2] > r[0]);
  const a = document.activeElement;
  const ar = a && a !== document.body ? a.getBoundingClientRect() : null;
  const current = [...document.querySelectorAll('[aria-current="page"],[aria-current="true"],[role="tab"][aria-selected="true"]')].filter(vis).map((el) => (el.getAttribute('aria-label') || el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 30)).join('|');
  return {
    hash: location.hash,
    where: location.hash.replace(/projectId=[^&]+/, 'projectId=*').split('?')[0] + ' · ' + current,
    textHash: fnv(text), restHash: fnv(restText), textRuns: runs,
    layers, expanded,
    statesHash: fnv(states),
    visibleCount,
    tips,
    active: ar ? { tag: a.tagName.toLowerCase(), aria: a.getAttribute('aria-label') || '', text: (a.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 48), rect: [Math.round(ar.left), Math.round(ar.top), Math.round(ar.right), Math.round(ar.bottom)] } : null,
  };
})()`

/** 某个点上最顶层的元素（判「被挡住」用）。 */
export const hitExpr = (x, y) => `(() => { const h = document.elementFromPoint(${Number(x)}, ${Number(y)}); return h ? { tag: h.tagName.toLowerCase(), aria: h.getAttribute('aria-label') || '', text: (h.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 48) } : null })()`

let feelSource = null
/**
 * _feel.mjs 的 scanFeel 只管把一只纯函数交给 `root.evaluate(fn, arg)`；给它一个只记录不执行的 root，
 * 就拿到那只函数和参数，原样拼成 read 能求值的表达式——检测规则只住 _feel.mjs 一处。
 */
export async function feelExpr(label = 'fullcheck') {
  if (!feelSource) {
    const captured = await scanFeel({ evaluate: (fn, arg) => ({ fn: fn.toString(), arg }) }, { label })
    feelSource = captured
  }
  return `(${feelSource.fn})(document.documentElement, ${JSON.stringify({ ...feelSource.arg, label })})`
}
