// 探查器用的只读页面探针：全是交给 `ui.mjs read` 的表达式串，只量 DOM、不改状态、不派事件、不碰 store。
//
//   ENRICH_EXPR      当前屏所有可交互元素的细节（补 snap：snap 只给 标签 / 文字 / aria / 坐标，最多 140 个，
//                    不给禁用、按下、data-* 钩子、是不是被盖住）。按 snap 同一口径取元素和文字，对得上。
//                    另给每项「在哪一层」（LAYER_MODEL：按产品的层级契约 src/design/overlayLayers.ts 的 z 档认）和整页的最上层弹层 topLayer。
//   DIGEST_EXPR      一屏的 DOM 摘要：可见文字指纹、弹层、交互状态指纹、焦点、当前页签、内容指纹——点前点后各取一份做差。
//   feelExpr()       _feel.mjs 的版面检测（出窗 / 重叠 / 截断 / 遮挡…）原样搬进 read：取它交给 evaluate 的那只函数，不另写一份检测。
import { scanFeel } from '../_feel.mjs'

/** snap 的取元素口径（ui-driver.mjs 的 snap）+ 它漏掉的几种可交互角色。 */
export const SNAP_SELECTOR = 'button,a,[role="button"],[role="tab"],[role="option"],[role="menuitem"],input,select,textarea,[contenteditable="true"]'
export const EXTRA_SELECTOR = '[role="menuitemcheckbox"],[role="menuitemradio"],[role="switch"],[role="checkbox"],[role="radio"],[role="combobox"],[role="slider"],[role="treeitem"],[role="link"]'
export const LAYER_SELECTOR = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[role="tooltip"],[aria-modal="true"],[data-nomi-select-dropdown]'

/**
 * 层模型（M2）：一个元素在哪一层，按产品自己的层级契约认（`NOMI_OVERLAY_Z_INDEX`：浮动面板 4000、应用弹窗 9000、
 * 对话框 9100、弹出菜单 9200、确认 9300、吐司 2147483647），不按类名猜。
 *   · 层 = 祖先里 z-index 最高的那个定位元素；身份取它在 body 下的那一支（Mantine 的遮罩和内容是同一个 portal 里的兄弟，
 *     共用一个身份）；在 #root 里的就取那个定位元素本身。
 *   · kind：z ≥ 9000、且是 body 下的 portal 或带菜单 / 列表 / 模态角色 → popup（真弹层：模态、菜单、下拉、锚点浮层）；
 *     悬停提示 → tooltip；吐司 → feedback；其余 z ≥ 3000（左栏抽屉、引导气泡）→ panel。
 *   · 只有 popup 能当「最上层弹层」把整页圈到它后面；panel / tooltip / feedback 只按命中算：中心点真被它盖住的才算在它后面
 *     （左栏抽屉没有遮罩，节点里原地的 role=dialog 面板、role=status 的引导气泡都不该把整页吞掉）。
 * 是一段函数源码，ENRICH_EXPR 和单测用的同一份。
 */
export const LAYER_MODEL = `
  const POPUP_ROLES = '[role="menu"],[role="listbox"],[role="alertdialog"],[aria-modal="true"]';
  const POPUP_CONTENT = '[role="menu"],[role="listbox"],[role="dialog"],[role="alertdialog"],[aria-modal="true"],.mantine-Popover-dropdown,[data-radix-popper-content-wrapper],[data-nomi-select-dropdown]';
  const zOf = (el) => { const s = getComputedStyle(el); if (s.position === 'static') return null; const z = parseInt(s.zIndex, 10); return Number.isFinite(z) ? z : null; };
  const layerIds = new Map();
  const layerOf = (el) => {
    let top = -1, topEl = null, bodyChild = null;
    for (let a = el; a && a !== document.body && a !== document.documentElement; a = a.parentElement) {
      const z = zOf(a);
      if (z !== null && z >= top) { top = z; topEl = a; }
      if (a.parentElement === document.body) bodyChild = a;
    }
    if (!topEl || top < 3000) return null;
    const portal = bodyChild && bodyChild.id !== 'root' ? bodyChild : null;
    const root = portal || topEl;
    const tooltip = root.matches('[role="tooltip"]') || !!root.querySelector('[role="tooltip"]');
    const popupRole = root.matches(POPUP_ROLES) || !!root.querySelector(POPUP_ROLES);
    const kind = top >= 2147483000 ? 'feedback' : tooltip ? 'tooltip' : top >= 9000 && (portal || popupRole) ? 'popup' : 'panel';
    if (!layerIds.has(root)) layerIds.set(root, layerIds.size + 1);
    // 名字按角色先后取（确认卡里有下拉时先认对话框，不认里面的 listbox）。
    const named = (root.matches('[role]') ? root : null) || ['alertdialog', 'dialog', 'menu', 'listbox', 'status'].map((r) => root.querySelector('[role="' + r + '"]')).find(Boolean) || root;
    const desc = kind + ':' + (named.getAttribute('role') || named.tagName.toLowerCase()) + (named.getAttribute('aria-label') ? '[' + named.getAttribute('aria-label').slice(0, 30) + ']' : '') + '@z' + top;
    return { id: layerIds.get(root), kind, z: top, desc, root };
  };
  const shown = (el) => { const r = el.getBoundingClientRect(); if (r.width < 3 || r.height < 3 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) return false; return typeof el.checkVisibility === 'function' ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : true; };
  const topLayerNow = () => {
    let best = null;
    const candidates = [...document.querySelectorAll(POPUP_CONTENT), ...[...document.body.children].filter((c) => c.id !== 'root')];
    for (const c of candidates) {
      if (!shown(c)) continue;
      const l = layerOf(c);
      if (!l || l.kind !== 'popup') continue;
      if (!best || l.z > best.z || (l.z === best.z && (best.root.compareDocumentPosition(l.root) & Node.DOCUMENT_POSITION_FOLLOWING))) best = l;
    }
    return best ? { id: best.id, z: best.z, desc: best.desc } : null;
  };
`

export const ENRICH_EXPR = `(() => {
  const SNAP = ${JSON.stringify(SNAP_SELECTOR)};
  const EXTRA = ${JSON.stringify(EXTRA_SELECTOR)};
  ${LAYER_MODEL}
  // 透明度按祖先连乘：悬停才显形的操作常把 opacity:0 挂在外层组上，元素自己是 1（M3）。
  const faded = (el) => { let o = 1; for (let a = el; a && a !== document.documentElement; a = a.parentElement) { o *= Number(getComputedStyle(a).opacity); if (o < 0.05) return true; } return false; };
  // 中心点落在某个会裁切的滚动祖先外面 = 要先滚动才看得见，不是被别的东西盖住。
  const scrollClipped = (el, cx, cy) => { for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) { const s = getComputedStyle(a); if (!/(auto|scroll|hidden|clip)/.test(s.overflowX + s.overflowY)) continue; const r = a.getBoundingClientRect(); if (cx < r.left - 1 || cx > r.right + 1 || cy < r.top - 1 || cy > r.bottom + 1) return true; } return false; };
  const topLayer = topLayerNow();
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
    const own = layerOf(e);
    const cover = !topmost && hit ? layerOf(hit) : null;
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
      hidden: style.visibility === 'hidden' || faded(e),
      offscreenX: !inX,
      topmost,
      coveredBy: topmost || !inX ? null : describe(hit),
      scrollClipped: !topmost && inX ? scrollClipped(e, cx, cy) : false,
      layer: own ? own.id : null,
      layerKind: own ? own.kind : null,
      coverLayer: cover && (!own || cover.id !== own.id) ? cover.id : null,
      coverLayerKind: cover && (!own || cover.id !== own.id) ? cover.kind : null,
      coverLayerDesc: cover && (!own || cover.id !== own.id) ? cover.desc : null,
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
  return { vw: innerWidth, vh: innerHeight, items: out, pointerOnly, topLayer };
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
  // 内容指纹（M5）：只取作品内容本身——时间轴片段、画布节点、文稿正文、分镜行、项目卡、素材卡——不取选中态带出来的东西
  // （选中片段时 Agent 输入框上挂的引用、「这一段」工具条）。撤销判据先看这一份。
  const ids = (sel, attr) => [...document.querySelectorAll(sel)].map((el) => attr ? el.getAttribute(attr) : '').sort().join(',');
  const editorText = [...document.querySelectorAll('.workbench-editor .ProseMirror')].map((el) => el.textContent).join('|');
  const content = ['clips=' + ids('[data-clip-id]', 'data-clip-id'), 'nodes=' + ids('.react-flow__node[data-id]', 'data-id'), 'doc=' + editorText, 'rows=' + ids('[data-storyboard-row]', 'data-storyboard-row') + '/' + document.querySelectorAll('[data-storyboard-row]').length, 'projects=' + ids('[data-project-card]', 'data-project-card') + '/' + document.querySelectorAll('[data-project-card]').length, 'assets=' + document.querySelectorAll('[data-asset-tile]').length].join(';');
  const a = document.activeElement;
  const ar = a && a !== document.body ? a.getBoundingClientRect() : null;
  const current = [...document.querySelectorAll('[aria-current="page"],[aria-current="true"],[role="tab"][aria-selected="true"]')].filter(vis).map((el) => (el.getAttribute('aria-label') || el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 30)).join('|');
  return {
    hash: location.hash,
    where: location.hash.replace(/projectId=[^&]+/, 'projectId=*').split('?')[0] + ' · ' + current,
    textHash: fnv(text), restHash: fnv(restText), contentHash: fnv(content), textRuns: runs,
    layers, expanded,
    statesHash: fnv(states),
    visibleCount,
    tips,
    active: ar ? { tag: a.tagName.toLowerCase(), aria: a.getAttribute('aria-label') || '', text: (a.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 48), rect: [Math.round(ar.left), Math.round(ar.top), Math.round(ar.right), Math.round(ar.bottom)] } : null,
  };
})()`

/** 某个点上最顶层的元素（判「被挡住」用）。 */
export const hitExpr = (x, y) => `(() => { const h = document.elementFromPoint(${Number(x)}, ${Number(y)}); return h ? { tag: h.tagName.toLowerCase(), aria: h.getAttribute('aria-label') || '', text: (h.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 48) } : null })()`

/**
 * 某个点上的同类控件（同标签、给了角色就同角色）：M1 还原梯子「原处那颗还在就再点一次」、M3「悬停后显形没有」用。
 * visible = 在最顶层且祖先透明度连乘不近 0。只读。
 */
export const controlAtExpr = (x, y, tag, role = '') => `(() => {
  const h = document.elementFromPoint(${Number(x)}, ${Number(y)});
  if (!h) return { found: false };
  const sel = ${JSON.stringify(String(tag || '*'))} + (${JSON.stringify(String(role || ''))} ? '[role="' + ${JSON.stringify(String(role || ''))} + '"]' : '');
  const el = h.closest(sel);
  if (!el) return { found: false, hit: h.tagName.toLowerCase() };
  let o = 1;
  for (let a = el; a && a !== document.documentElement; a = a.parentElement) o *= Number(getComputedStyle(a).opacity);
  const r = el.getBoundingClientRect();
  return { found: true, visible: o >= 0.05 && getComputedStyle(el).visibility !== 'hidden', x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), aria: el.getAttribute('aria-label') || '', text: (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 48) };
})()`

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
