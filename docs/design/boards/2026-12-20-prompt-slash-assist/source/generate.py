# -*- coding: utf-8 -*-
"""Generate the static .dc.html artboards for the prompt `/` menu + inline assist boards.
Output: <root>/project/*.dc.html and canvas.json. Static markup only (no holes)."""
import json, os, sys, datetime

ROOT = sys.argv[1]
P = os.path.join(ROOT, 'project')
os.makedirs(P, exist_ok=True)

HELMET = r'''<helmet>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&amp;display=swap" rel="stylesheet">
<style>
body{margin:0}
.L{--bg:oklch(0.985 0.003 90);--paper:oklch(1 0 0);--ink:oklch(0.22 0.01 80);--ink80:oklch(0.34 0.01 80);--ink60:oklch(0.50 0.01 80);--ink40:oklch(0.68 0.01 80);--ink20:oklch(0.88 0.005 80);--ink05:oklch(0.97 0.003 80);--line:oklch(0.91 0.004 80);--lines:oklch(0.95 0.003 80);--acc:oklch(0.55 0.13 250);--accs:color-mix(in srgb,oklch(0.55 0.13 250) 12%,oklch(1 0 0));--dang:oklch(0.45 0.13 25);--dangs:oklch(0.955 0.021 25);--succ:oklch(0.45 0.09 145);--succs:oklch(0.962 0.033 145);--hover:rgba(60,60,67,0.06);--ovl:rgba(255,255,255,0.82);--sh:0 2px 4px oklch(0 0 0 / 0.04),0 8px 24px oklch(0 0 0 / 0.06);--shs:0 1px 2px oklch(0 0 0 / 0.04),0 1px 1px oklch(0 0 0 / 0.03);--hatch:oklch(0.955 0.004 80);color:var(--ink);background:var(--bg)}
.D{--bg:oklch(0.18 0.006 80);--paper:oklch(0.235 0.007 80);--ink:oklch(0.93 0.006 85);--ink80:oklch(0.84 0.006 85);--ink60:oklch(0.70 0.006 85);--ink40:oklch(0.62 0.006 85);--ink20:oklch(0.42 0.006 85);--ink05:oklch(0.30 0.006 85);--line:oklch(0.36 0.007 80);--lines:oklch(0.31 0.007 80);--acc:oklch(0.70 0.13 250);--accs:color-mix(in srgb,oklch(0.70 0.13 250) 26%,oklch(0.235 0.007 80));--dang:oklch(0.82 0.13 25);--dangs:oklch(0.3 0.048 25);--succ:oklch(0.82 0.09 145);--succs:oklch(0.295 0.042 145);--hover:oklch(1 0 0 / 0.055);--ovl:oklch(0.24 0.007 80 / 0.86);--sh:0 2px 5px oklch(0 0 0 / 0.30),0 14px 34px oklch(0 0 0 / 0.32);--shs:0 1px 2px oklch(0 0 0 / 0.32),0 1px 1px oklch(0 0 0 / 0.22);--hatch:oklch(0.21 0.006 80);color:var(--ink);background:var(--bg)}
.ff{font-family:Inter,-apple-system,"PingFang SC","Hiragino Sans GB",system-ui,sans-serif}
.mono{font-family:ui-monospace,SFMono-Regular,"SF Mono",Menlo,monospace}
.del{background:var(--dangs);color:var(--dang);text-decoration:line-through;border-radius:4px}
.add{background:var(--succs);color:var(--succ);text-decoration:underline;text-underline-offset:3px;border-radius:4px}
.pend{background:var(--accs);border-radius:4px}
.q{color:var(--acc);background:var(--accs);border-radius:3px;padding:0 1px}
.caret{display:inline-block;width:1px;height:15px;background:var(--acc);vertical-align:-2px;margin-left:1px}
a{color:var(--acc)}a:hover{color:var(--ink)}
</style>
</helmet>'''

def page(title, lang, w, h, body):
    return f'''<!doctype html>
<html lang="{lang}">
<head>
<meta charset="utf-8">
<title>{title}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
{HELMET}
<div class="ff" style="width:{w}px;height:{h}px;box-sizing:border-box;overflow:hidden;background:oklch(0.94 0.003 80);color:oklch(0.22 0.01 80)">
{body}
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{{"$preview":{{"width":{w},"height":{h}}}}}'>
class Component extends DCLogic {{
renderVals() {{
return {{}};
}}
}}
</script>
</body>
</html>
'''

# ---------- icons (Tabler geometry, stroke) ----------
def svg(paths, size=16, sw=2, color='currentColor'):
    inner = ''.join(f'<path d="{d}"></path>' for d in paths)
    return (f'<svg aria-hidden="true" width="{size}" height="{size}" viewBox="0 0 24 24" fill="none" stroke="{color}" '
            f'stroke-width="{sw}" stroke-linecap="round" stroke-linejoin="round">{inner}</svg>')
I_FILE = ['M14 3v4a1 1 0 0 0 1 1h4', 'M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2z', 'M9 9l1 0', 'M9 13l6 0', 'M9 17l6 0']
I_LANG = ['M4 5h7', 'M9 3v2c0 4.418 -2.239 8 -5 8', 'M5 9c0 2.144 2.952 3.908 6.7 4', 'M12 20l4 -9l4 9', 'M19.1 18h-6.2']
I_UP = ['M12 5l0 14', 'M18 11l-6 -6', 'M6 11l6 -6']
I_DOWN = ['M6 9l6 6l6 -6']
I_CHECK = ['M5 12l5 5l10 -10']
I_X = ['M18 6l-12 12', 'M6 6l12 12']
I_REFRESH = ['M20 11a8.1 8.1 0 0 0 -15.5 -2m-.5 -4v4h4', 'M4 13a8.1 8.1 0 0 0 15.5 2m.5 4v-4h-4']
I_PLUS = ['M12 5l0 14', 'M5 12l14 0']
I_PHOTO = ['M15 8h.01', 'M3 6a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v12a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3v-12z', 'M3 16l5 -5c.928 -.893 2.072 -.893 3 0l5 5', 'M14 14l1 -1c.928 -.893 2.072 -.893 3 0l3 3']
I_CUBE = ['M21 16.008v-8.018a1.98 1.98 0 0 0 -1 -1.717l-7 -4.008a2.016 2.016 0 0 0 -2 0l-7 4.008c-.619 .355 -1 1.01 -1 1.718v8.018c0 .709 .381 1.363 1 1.717l7 4.008a2.016 2.016 0 0 0 2 0l7 -4.008c.619 -.355 1 -1.01 1 -1.718z', 'M12 22v-10', 'M12 12l8.73 -5.04', 'M3.27 6.96l8.73 5.04']
I_BOOKS = ['M5 4m0 1a1 1 0 0 1 1 -1h2a1 1 0 0 1 1 1v14a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1z', 'M9 4m0 1a1 1 0 0 1 1 -1h2a1 1 0 0 1 1 1v14a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1z', 'M5 8h4', 'M9 16h4', 'M13.803 4.56l2.184 -.53c.562 -.135 1.133 .19 1.282 .732l3.695 13.418a1.02 1.02 0 0 1 -.634 1.219l-.133 .041l-2.184 .53c-.562 .135 -1.133 -.19 -1.282 -.732l-3.695 -13.418a1.02 1.02 0 0 1 .634 -1.219l.133 -.041z']
I_PLUG = ['M7 12l5 5l-1.5 1.5a3.536 3.536 0 1 1 -5 -5l1.5 -1.5z', 'M17 12l-5 -5l1.5 -1.5a3.536 3.536 0 1 1 5 5l-1.5 1.5z', 'M3 21l2.5 -2.5', 'M18.5 5.5l2.5 -2.5', 'M10 11l-2 2', 'M13 14l-2 2']

def nmark(size=16, inv=False):
    # NomiLogoMark stand-in: ink rounded square with paper N (matches the baseline toolbar glyph)
    bg, fg = ('var(--paper)', 'var(--ink)') if inv else ('var(--ink)', 'var(--paper)')
    return (f'<span aria-hidden="true" style="display:inline-flex;align-items:center;justify-content:center;width:{size}px;height:{size}px;'
            f'border-radius:{max(3,size//4)}px;background:{bg};color:{fg};font-size:{int(size*0.66)}px;font-weight:700;line-height:1">N</span>')

def iconbtn(inner, label, active=False, disabled=False, ring=False):
    bg = 'var(--hover)' if active else 'transparent'
    op = 'opacity:.4;' if disabled else ''
    rg = 'box-shadow:0 0 0 2px var(--acc);' if ring else ''
    return (f'<button type="button" aria-label="{label}" style="width:28px;height:28px;border:0;border-radius:8px;background:{bg};{op}{rg}'
            f'display:inline-flex;align-items:center;justify-content:center;color:var(--ink60);padding:0">{inner}</button>')

def sep():
    return '<span aria-hidden="true" style="width:1px;height:18px;background:var(--line);margin:0 4px"></span>'

def chip_ref(label):
    return (f'<span style="display:inline-flex;align-items:center;gap:4px;height:20px;padding:0 6px 0 3px;margin:0 2px;border-radius:6px;'
            f'background:var(--accs);color:var(--acc);font-size:12px;vertical-align:1px">'
            f'<span style="width:14px;height:14px;border-radius:3px;background:linear-gradient(135deg,oklch(0.45 0.08 250),oklch(0.62 0.12 330))"></span>{label}</span>')

T = {
 'zh': dict(node='雨夜街口 · 定场', nodeKind='图片节点', model='图像模型', count='1 个', tools='工具', mine='我的提示词', builtin='内置提示词',
   assist='帮写', assistD='按你的一句话改这条，先看改动再接受', tr='翻译', trD='中英互译，一步撤销',
   p1='雨夜霓虹 · 冷色定场', p1d='积水倒影、霓虹招牌、冷蓝主调', p2='胶片颗粒', p2d='35mm 颗粒、轻微光晕、低饱和',
   b1='电影感光影', b1d='侧逆光、体积光、浅景深', b2='微笑 · 表情预设', b2d='嘴角上扬、眼神放松',
   skills='技能', s1='编剧 · Kasdan', s1d='三幕结构拆场，给每场冲突与转折', s2='拆镜头', s2d='按导演法论把剧本拆成分镜表',
   goLib='去 Skill 库', textModel='文本模型', skillBtn='Skill', auto='自动改',
   empty='没有匹配的提示词', ph='打 @ 引用参考，打 / 插入提示词或工具',
   promptA='雨夜老街口的定场画面，霓虹与积水，冷色调，电影感。',
   agentMsg='把第 3 镜改成黄昏，再出两张', agentDraft='照这张图的氛围，', ref='图1',
   barPh='如：换成黄昏、情绪更紧张、加点雾气…（留空直接帮写）', barIdea='说一句想法，Nomi 帮你写这条', working='正在改…',
   req='更有电影感', retry='用原要求重来', accept='接受 Enter', discard='放弃 Esc', nLabel='Nomi 帮写',
   failed='没改成：网络断了', stale='原文改过了，这次结果没有写入', noModel='还没有可用的文本模型，请先点「连接模型」接入', connect='连接模型',
   unchanged='模型返回的内容和原文一样', unavail='先连接一个文本模型',
   delA='霓虹与积水，冷色调，电影感。', addA='远景俯拍，湿漉漉的石板路倒映粉蓝霓虹招牌，细雨斜落，冷蓝主调里夹一点暖黄路灯，浅景深，胶片颗粒。',
   keepA='雨夜老街口的定场画面，'),
 'en': dict(node='Rainy corner · Establishing', nodeKind='Image node', model='Image model', count='1', tools='Tools', mine='My prompts', builtin='Built-in prompts',
   assist='Write with Nomi', assistD='Rewrite from one line; review first', tr='Translate', trD='Chinese ↔ English, one undo',
   p1='Rainy neon · Cool establishing', p1d='Puddle reflections, neon signs, cool blue', p2='Film grain', p2d='35mm grain, soft halation, low saturation',
   b1='Cinematic lighting', b1d='Rim backlight, volumetric light, shallow DOF', b2='Smile · Expression preset', b2d='Corners of the mouth up, relaxed eyes',
   skills='Skills', s1='Screenwriter · Kasdan', s1d='Break scenes into three acts with conflict and turns', s2='Shot breakdown', s2d='Turn a script into a shot list',
   goLib='Skill library', textModel='Text model', skillBtn='Skill', auto='Auto edit',
   empty='No matching prompts', ph='Type @ to reference, / for prompts and tools',
   promptA='Establishing shot of an old street corner on a rainy night, neon and puddles, cool tones, cinematic.',
   agentMsg='Make shot 3 dusk and render two more', agentDraft='Match the mood of this image, ', ref='Image 1',
   barPh='e.g. make it dusk, tenser, add fog… (leave empty to just improve)', barIdea='Tell Nomi what this prompt should show', working='Editing…',
   req='More cinematic', retry='Try again with the same request', accept='Accept Enter', discard='Discard Esc', nLabel='Write with Nomi',
   failed='Could not edit: the network dropped', stale='The prompt changed — this result was not applied', noModel='No text model is available yet. Select “Connect” to connect a model first.', connect='Connect',
   unchanged='The model returned the same text', unavail='Connect a text model first',
   delA='neon and puddles, cool tones, cinematic.', addA='wide high-angle shot, wet cobblestones mirroring pink-blue neon signs, fine slanted rain, a cool blue palette with a touch of warm street-lamp yellow, shallow depth of field, film grain.',
   keepA='Establishing shot of an old street corner on a rainy night, '),
}

# ---------- suggestion menu (one kernel shell for @ and /) ----------
def row(icon_html, title, desc, sel=False, disabled=False, reason=None, kbd=None):
    bg = 'var(--accs)' if sel else 'transparent'
    op = ''
    dc = 'var(--ink60)' if disabled else 'var(--ink40)'
    d = f'<span style="display:block;font-size:11px;line-height:15px;color:{dc};white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{reason or desc}</span>' if (desc or reason) else ''
    return (f'<div role="option" aria-selected="{"true" if sel else "false"}" aria-disabled="{"true" if disabled else "false"}" '
            f'style="display:flex;align-items:center;gap:8px;padding:4px 6px;border-radius:6px;background:{bg};{op}">'
            f'<span style="width:28px;height:28px;flex:none;border-radius:6px;background:var(--ink05);display:inline-flex;align-items:center;justify-content:center;color:var(--ink60);{"opacity:.4;" if disabled else ""}">{icon_html}</span>'
            f'<span style="min-width:0;flex:1"><span style="display:block;font-size:12px;line-height:16px;color:{"var(--ink40)" if disabled else "var(--ink80)"};white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{title}</span>{d}</span>'
            + (f'<span class="mono" style="flex:none;font-size:10px;color:var(--ink40)">{kbd}</span>' if kbd else '') + '</div>')

def thumb(hue):
    return f'<span style="width:28px;height:28px;border-radius:6px;background:linear-gradient(135deg,oklch(0.42 0.07 {hue}),oklch(0.70 0.10 {hue+60}))"></span>'

def ghead(t):
    return f'<div style="padding:6px 6px 2px;font-size:11px;line-height:14px;color:var(--ink40)">{t}</div>'

def menu(rows_html, width=300, footer=None, maxh=None, scroll=False):
    mh = f'max-height:{maxh}px;overflow:hidden;' if maxh else ''
    foot = (f'<div style="margin-top:4px;border-top:1px solid var(--line);padding:4px 2px 0"><div style="display:flex;align-items:center;gap:6px;padding:5px 6px;font-size:12px;color:var(--ink60)">'
            f'{svg(I_BOOKS,14,1.8)}{footer}</div></div>') if footer else ''
    sb = ('<span aria-hidden="true" style="position:absolute;right:3px;top:40px;width:3px;height:120px;border-radius:2px;background:var(--ink20)"></span>' if scroll else '')
    return (f'<div role="listbox" style="position:relative;width:{width}px;box-sizing:border-box;display:flex;flex-direction:column;gap:1px;padding:5px;border-radius:8px;'
            f'border:1px solid var(--line);background:var(--paper);box-shadow:var(--sh);{mh}">{rows_html}{foot}{sb}</div>')

def canvas_rows(L, sel=0, tool_disabled=False, filtered=None):
    r = []
    if filtered == 'none':
        r.append(ghead(L['tools']))
        r.append(row(nmark(16), L['assist'], L['assistD'], sel=True))
        r.append(f'<div style="padding:8px 6px 6px;font-size:12px;color:var(--ink40)">{L["empty"]}</div>')
        return ''.join(r)
    r.append(ghead(L['tools']))
    r.append(row(nmark(16), L['assist'], L['assistD'], sel=(sel == 0 and not tool_disabled), disabled=tool_disabled, reason=(L['unavail'] if tool_disabled else None)))
    r.append(row(svg(I_LANG, 16, 1.8), L['tr'], L['trD'], disabled=tool_disabled, reason=(L['unavail'] if tool_disabled else None)))
    r.append(ghead(L['mine']))
    r.append(row(thumb(250), L['p1'], L['p1d'], sel=(sel == 2 or (tool_disabled and sel == 0))))
    r.append(row(thumb(40), L['p2'], L['p2d']))
    r.append(ghead(L['builtin']))
    r.append(row(thumb(200), L['b1'], L['b1d']))
    r.append(row(thumb(10), L['b2'], L['b2d']))
    return ''.join(r)

def agent_rows(L, sel=0):
    r = [ghead(L['skills']),
         row(svg(I_CUBE, 16, 1.6), L['s1'], L['s1d'], sel=(sel == 0)),
         row(svg(I_CUBE, 16, 1.6), L['s2'], L['s2d']),
         ghead(L['mine']),
         row(thumb(250), L['p1'], L['p1d']),
         ghead(L['builtin']),
         row(thumb(200), L['b1'], L['b1d'])]
    return ''.join(r)

def mention_rows(L, zh):
    cur = '当前参考' if zh else 'Current references'
    can = '画布节点' if zh else 'Canvas nodes'
    tag1 = '图1' if zh else 'Image 1'
    will = '将连线' if zh else 'Will connect'
    def mrow(h, label, tag, sel=False, soft=True):
        bg = 'var(--accs)' if sel else 'transparent'
        t = (f'<span style="flex:none;border-radius:4px;background:var(--accs);color:var(--acc);font-size:11px;padding:2px 5px">{tag}</span>' if soft else
             f'<span style="flex:none;display:inline-flex;gap:3px;align-items:center;border-radius:4px;background:var(--ink05);color:var(--ink60);font-size:11px;padding:2px 5px">{svg(I_PLUG,11,1.8)}{tag}</span>')
        return (f'<div style="display:flex;align-items:center;gap:8px;padding:4px 6px;border-radius:6px;background:{bg}">'
                f'<span style="width:26px;height:26px;border-radius:6px;background:linear-gradient(135deg,oklch(0.42 0.07 {h}),oklch(0.70 0.10 {h+60}))"></span>'
                f'<span style="flex:1;font-size:11px;color:var(--ink80)">{label}</span>{t}</div>')
    return (ghead(cur) + mrow(250, ('雨夜街口.png' if zh else 'rainy-corner.png'), tag1, sel=True) + ghead(can)
            + mrow(30, ('黄昏街景 · 节点' if zh else 'Dusk street · node'), will, soft=False))

# ---------- canvas node composer (560 fixed width) ----------
def node_card(L):
    return (f'<div style="font-size:12px;color:var(--ink60);margin:0 0 8px">{L["node"]}</div>'
            f'<div style="width:300px;height:120px;border-radius:10px;border:1px solid var(--line);box-shadow:var(--shs);'
            f'background:repeating-linear-gradient(135deg,var(--hatch) 0 14px,var(--paper) 14px 15px);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px">'
            f'<span style="width:34px;height:34px;border-radius:50%;background:var(--ink);color:var(--paper);display:inline-flex;align-items:center;justify-content:center">{svg(I_PHOTO,18,1.8)}</span>'
            f'<span style="font-size:12px;font-weight:600">{L["nodeKind"]}</span></div>')

def composer(L, prompt_html, overlay=None, overlay_left=120, overlay_top=None, bar=None, n_state='idle', prompt_box_extra='', marker=None, n_disabled=False, prompt_minh=64):
    n_icon = svg(I_X, 16, 2) if n_state in ('open', 'running', 'result') else nmark(16)
    tools = (iconbtn(svg(I_FILE, 16, 1.8), 'prompts') + iconbtn(svg(I_LANG, 16, 1.8), 'translate') +
             iconbtn(n_icon, L['nLabel'], active=(n_state != 'idle'), disabled=n_disabled, ring=(marker == 'n')))
    bar_html = f'<div style="margin-top:8px">{bar}</div>' if bar else ''
    ov = ''
    if overlay:
        top = overlay_top if overlay_top is not None else 44
        ov = f'<div style="position:absolute;left:{overlay_left}px;top:{top}px;z-index:2">{overlay}</div>'
    return (f'<div style="position:relative;width:560px;box-sizing:border-box;padding:12px;border-radius:12px;border:1px solid var(--line);background:var(--paper);box-shadow:var(--sh)">'
            f'<div style="font-size:13px;line-height:22px;min-height:{prompt_minh}px;color:var(--ink);{prompt_box_extra}">{prompt_html}</div>'
            f'{bar_html}'
            f'<div style="display:flex;align-items:center;gap:4px;margin-top:10px">'
            f'<span style="display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 10px;border-radius:999px;border:1px solid var(--line);font-size:12px;color:var(--ink80)">{L["model"]}{svg(I_DOWN,14,2)}</span>'
            f'{sep()}{tools}{sep()}'
            f'<span style="display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 10px;border-radius:999px;border:1px solid var(--line);font-size:12px;color:var(--ink80)">{L["count"]}{svg(I_DOWN,12,2)}</span>'
            f'<span style="margin-left:auto;width:30px;height:30px;border-radius:50%;background:var(--ink);color:var(--paper);display:inline-flex;align-items:center;justify-content:center">{svg(I_UP,16,2)}</span>'
            f'</div>{ov}</div>')

def host_canvas(theme, L, inner, w=640, h=None, label=None):
    hh = f'height:{h}px;' if h else ''
    lab = f'<div style="font-size:11px;color:var(--ink40);margin-bottom:10px" class="mono">{label}</div>' if label else ''
    return (f'<div class="{theme}" style="width:{w}px;{hh}box-sizing:border-box;padding:20px 24px;border-radius:14px;border:1px solid var(--line);'
            f'background-color:var(--bg);background-image:radial-gradient(var(--ink20) 1px,transparent 1px);background-size:18px 18px;overflow:hidden">{lab}{inner}</div>')

# ---------- assist bar (shared rewrite-session bar, prompt host) ----------
def abar(L, state, req=None):
    right = ''
    val = ''
    ph = L['barPh']
    extra = ''
    if state == 'menu':
        right = f'<span style="width:28px;height:28px;border-radius:8px;display:inline-flex;align-items:center;justify-content:center;color:var(--ink40)">{svg(I_UP,16,2)}</span>'
    elif state == 'idea':
        ph = L['barIdea']
        right = f'<span style="width:28px;height:28px;border-radius:8px;display:inline-flex;align-items:center;justify-content:center;color:var(--ink20)">{svg(I_UP,16,2)}</span>'
    elif state == 'running':
        val = req or ''
        right = (f'<span style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--ink60)">'
                 f'<span style="width:14px;height:14px;border-radius:50%;border:2px solid var(--ink20);border-top-color:var(--acc)"></span>{L["working"]}</span>')
    elif state in ('result', 'failed', 'stale', 'unchanged'):
        val = req or ''
        right = f'<span aria-label="{L["retry"]}" style="width:28px;height:28px;border-radius:8px;display:inline-flex;align-items:center;justify-content:center;color:var(--ink60)">{svg(I_REFRESH,14,2)}</span>'
        if state == 'failed':
            extra = f'<div role="alert" style="padding:2px 10px 0;font-size:12px;color:var(--dang)">{L["failed"]}</div>'
        if state == 'stale':
            extra = f'<div role="status" style="padding:2px 10px 0;font-size:12px;color:var(--dang)">{L["stale"]}</div>'
        if state == 'unchanged':
            extra = f'<div role="status" style="padding:2px 10px 0;font-size:12px;color:var(--ink60)">{L["unchanged"]}</div>'
    elif state == 'nomodel':
        right = ''
        extra = (f'<div role="alert" style="display:flex;align-items:center;gap:8px;padding:2px 10px 0;font-size:12px;color:var(--ink60)">{L["noModel"]}'
                 f'<span style="flex:none;display:inline-flex;align-items:center;height:24px;padding:0 10px;border-radius:999px;background:var(--accs);color:var(--acc);font-weight:500">{L["connect"]}</span></div>')
    text = (f'<span style="flex:1;min-width:0;font-size:13px;color:var(--ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{val}</span>' if val else
            f'<span style="flex:1;min-width:0;font-size:13px;color:var(--ink40);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{ph}</span>')
    return (f'<div role="group" style="display:flex;flex-direction:column;gap:6px;padding:6px;border-radius:12px;border:1px solid var(--line);background:var(--ovl);box-shadow:var(--sh)">'
            f'<div style="display:flex;align-items:center;gap:8px;height:32px;padding:0 6px 0 10px;border-radius:8px;background:var(--hover)">{nmark(16)}{text}{right}</div>{extra}</div>')

def accept_group(L):
    def b(ic, tip):
        return (f'<span role="button" aria-label="{tip}" style="width:24px;height:24px;border-radius:50%;border:1px solid var(--line);background:var(--paper);box-shadow:var(--sh);'
                f'display:inline-flex;align-items:center;justify-content:center;color:var(--ink60)">{svg(ic,14,2.2)}</span>')
    return f'<span style="display:inline-flex;gap:2px;margin-left:8px;vertical-align:middle">{b(I_CHECK, L["accept"])}{b(I_X, L["discard"])}</span>'

def tip(text):
    return f'<span style="display:inline-block;margin-left:6px;vertical-align:middle;padding:2px 8px;border-radius:6px;background:var(--ink);color:var(--paper);font-size:11px">{text}</span>'

# ---------- agent 320 float ----------
def agent_float(theme, L, draft_html, overlay=None, height=560, note=None, ref_chip=True, ov_bottom=118):
    chips = (f'<div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:6px">'
             f'<span style="display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 6px;border-radius:6px;border:1px solid var(--line);font-size:12px;color:var(--ink80)">'
             f'<span style="width:16px;height:16px;border-radius:3px;background:linear-gradient(135deg,oklch(0.45 0.08 250),oklch(0.62 0.12 330))"></span>{L["ref"]}.png {svg(I_X,12,2)}</span></div>') if ref_chip else ''
    ov = f'<div style="position:absolute;left:16px;bottom:{ov_bottom}px;z-index:2">{overlay}</div>' if overlay else ''
    return (f'<div class="{theme}" style="position:relative;width:320px;height:{height}px;box-sizing:border-box;border-radius:14px;border:1px solid var(--line);background:var(--paper);box-shadow:var(--sh);overflow:hidden;display:flex;flex-direction:column">'
            f'<div style="height:44px;display:flex;align-items:center;gap:8px;padding:0 14px;border-bottom:1px solid var(--lines)">{nmark(20)}<span style="font-size:13px;font-weight:600">Nomi</span></div>'
            f'<div style="flex:1;padding:14px;display:flex;flex-direction:column;gap:10px">'
            f'<div style="align-self:flex-end;max-width:220px;padding:8px 10px;border-radius:12px;background:var(--accs);font-size:13px;line-height:19px">{L["agentMsg"]}</div></div>'
            f'<div style="margin:0 10px 10px;padding:10px;border-radius:12px;border:1px solid var(--line);background:var(--paper)">{chips}'
            f'<div style="font-size:13px;line-height:20px;min-height:40px">{draft_html}</div>'
            f'<div style="display:flex;align-items:center;gap:4px;margin-top:8px;font-size:12px;color:var(--ink80);white-space:nowrap">'
            f'<span style="width:26px;height:26px;display:inline-flex;align-items:center;justify-content:center;color:var(--ink60)">{svg(I_PLUS,16,2)}</span>'
            f'<span style="display:inline-flex;align-items:center;gap:2px;padding:0 4px">{L["textModel"]}{svg(I_DOWN,12,2)}</span>'
            f'<span style="display:inline-flex;align-items:center;gap:4px;height:26px;padding:0 8px;border-radius:8px;background:var(--hover)">{svg(I_CUBE,14,1.6)}{L["skillBtn"]}</span>'
            f'<span style="margin-left:auto;display:inline-flex;align-items:center;gap:2px;color:var(--ink60)">{L["auto"]}{svg(I_DOWN,12,2)}</span>'
            f'<span style="width:28px;height:28px;border-radius:50%;background:var(--ink);color:var(--paper);display:inline-flex;align-items:center;justify-content:center">{svg(I_UP,15,2)}</span>'
            f'</div></div>{ov}</div>')

def note(text, w=300):
    return f'<div style="width:{w}px;font-size:12px;line-height:18px;color:oklch(0.40 0.01 80)">{text}</div>'

def board_head(title, sub):
    return (f'<div style="margin-bottom:24px"><h1 style="margin:0;font-size:26px;font-weight:600;letter-spacing:-0.01em">{title}</h1>'
            f'<p style="margin:6px 0 0;font-size:14px;line-height:1.6;color:oklch(0.50 0.01 80);max-width:1300px">{sub}</p></div>')

def cap(t):
    return f'<div style="font-size:13px;font-weight:600;margin:0 0 8px;color:oklch(0.30 0.01 80)">{t}</div>'

COMBOS = [('L', 'zh', '亮 · 中'), ('D', 'zh', '暗 · 中'), ('L', 'en', 'Light · EN'), ('D', 'en', 'Dark · EN')]

# ================= A1: `/` in canvas node composer =================
def a1():
    cells = []
    for th, lg, lab in COMBOS:
        L = T[lg]
        sp = ' ' if lg == 'en' else ''
        Q = '<span class="q">/</span><span class="caret"></span>'
        if lg == 'zh':
            prompt = chip_ref("@" + L["ref"]) + L['keepA'] + Q + L['delA']
            ov_left, ov_top = 228, 40
        else:
            prompt = chip_ref("@" + L["ref"]) + sp + L['promptA'] + sp + Q
            ov_left, ov_top = 196, 62
        inner = node_card(L) + '<div style="height:10px"></div>' + composer(L, prompt, overlay=menu(canvas_rows(L)), overlay_left=ov_left, overlay_top=ov_top)
        cells.append(f'<div>{cap(lab)}{host_canvas(th, L, inner, w=660, h=650)}</div>')
    body = ('<div style="padding:48px">' + board_head('A1 · 画布节点生成框：打 / 唤起浮层（亮 / 暗 × 中 / 英）',
            '句中任意位置打 / 即开，左缘对齐光标、在下一行弹出；焦点始终留在提示词里（↑↓ 移动，Enter 选中，Esc 关；Tab 不选）。分组只列有真数据来源的三组：工具（帮写、翻译）/ 我的提示词 / 内置提示词。选中提示词 = 把 /查询 换成这段文字（带参考图的照旧带上），一笔可撤销；选中「帮写」= 打开下方结果条；任何一项都不生成、不花钱。模型名一律写「图像模型」。')
            + '<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:40px 48px">' + ''.join(cells) + '</div></div>')
    return page('A1 画布节点 / 浮层', 'zh-CN', 1500, 1620, body)

# ================= A2: same kernel in the Agent 320 float =================
def a2():
    cells = []
    for th, lg, lab in COMBOS:
        L = T[lg]
        draft = f'{L["agentDraft"]}<span class="q">/</span><span class="caret"></span>'
        cells.append(f'<div>{cap(lab)}' + agent_float(th, L, draft, overlay=menu(agent_rows(L), width=288, footer=L['goLib']), ov_bottom=150) + '</div>')
    L = T['zh']
    # IME composing frame + Enter guard frame
    ime = agent_float('L', L, '照这张图的氛围，<span style="text-decoration:underline;text-decoration-style:dotted">zheng</span><span class="caret"></span>', height=560)
    body = ('<div style="padding:48px">' + board_head('A2 · Agent 320 浮窗：同一个浮层，不放帮写（亮 / 暗 × 中 / 英）',
            '和 A1 同一个浮层内核、同一外壳与键位，只是分组不同：技能 / 我的提示词 / 内置提示词；底部保留已拍板的「去 Skill 库」。行首以外也能唤起（今天只认整段以 / 开头）。选中技能或提示词 = 在输入框上方挂芯片（与今天相同），把 /查询 删掉。浮层在 320 宽里向上翻，宽 288 = 320 − 2×16。')
            + '<div style="display:flex;gap:36px;align-items:flex-start">' + ''.join(cells) + '</div>'
            + '<div style="display:flex;gap:36px;align-items:flex-start;margin-top:40px">'
            + f'<div>{cap("组字中（拼音未上屏）：浮层不开不关")}{ime}</div>'
            + '<div style="display:flex;flex-direction:column;gap:14px;padding-top:28px">'
            + note('<b>Enter 防误发</b>：浮层开着时 Enter 只选中当前行，不发消息。实现上 Agent 输入框改认内核导出的「任一浮层开着」查询，不再只读 @ 那一个插件键（★9 ①）。', 420)
            + note('<b>组字</b>：中文 / 日文输入法组字期间（isComposing）不打开、不关闭、不移动选中；Enter 只上屏（★9 ②）。', 420)
            + note('<b>不放帮写</b>（协调裁决 2）：给 Agent 的话由 Agent 理解；提示词的家在节点与镜头，帮写只在那里。所以 A2 的浮层没有「工具」组，也没有结果条与改动高亮。', 420)
            + note('<b>旧弹层的去处</b>（10-24 已拍板 LibraryPointers）：搜索框 → / 后面直接打字就是搜索；「全部 / 技能 / 提示词」三个分类 → 分组头；行脸（缩略图 + 名字 + 一句）保留；「去 Skill 库」保留在底部；底栏「Skill」钮 → 在光标处插入 / 打开同一个浮层。此项改的是用户拍过的样子，列为拍板对比项 ①②。', 420)
            + '</div></div></div>')
    return page('A2 Agent 浮窗 / 浮层', 'zh-CN', 1500, 1380, body)

# ================= B1: assist overlaid on the original (canvas host only) =================
def b1():
    L = T['zh']
    keep, dl, ad = L['keepA'], L['delA'], L['addA']
    ref = chip_ref('@' + L['ref'])
    f1 = composer(L, f'{ref}{L["promptA"]}', bar=abar(L, 'menu'), n_state='open', marker='n')
    f2 = composer(L, f'{ref}<span class="pend">{L["promptA"]}</span>', bar=abar(L, 'running', L['req']), n_state='running')
    f3 = composer(L, f'{ref}{keep}<span class="del">{dl}</span><span class="add">{ad}</span>{accept_group(L)}{tip(L["accept"])}', bar=abar(L, 'result', L['req']), n_state='result')
    f4 = composer(L, f'{ref}{keep}{ad}', n_state='idle')
    flow = ''.join([
        f'<div>{cap("① 点 B 簇 Nomi 钮（原「AI 优化」同一位置同一图标）→ 结果条出现，可补一句")}{host_canvas("L", L, f1, w=620)}</div>',
        f'<div>{cap("② 运行中：原文淡底，条里「正在改…」；再点 ✕ 或 Esc = 取消，原文不动")}{host_canvas("L", L, f2, w=620)}</div>',
        f'<div>{cap("③ 结果叠在原文上：删线 + 新增，@图1 胶囊原样保留；✓ / Enter 接受，✕ / Esc 放弃")}{host_canvas("L", L, f3, w=620)}</div>',
        f'<div>{cap("④ 接受后：一笔编辑器事务，结果条收起；Cmd+Z 一步回到原文")}{host_canvas("L", L, f4, w=620)}</div>',
    ])
    combos = []
    for th, lg, lab in COMBOS[1:]:
        Lx = T[lg]
        sp = ' ' if lg == 'en' else ''
        p = f'{chip_ref("@" + Lx["ref"])}{sp}{Lx["keepA"]}<span class="del">{Lx["delA"]}</span><span class="add">{Lx["addA"]}</span>{accept_group(Lx)}'
        combos.append(f'<div>{cap("③ 结果 · " + lab)}{host_canvas(th, Lx, composer(Lx, p, bar=abar(Lx, "result", Lx["req"]), n_state="result"), w=620)}</div>')
    body = ('<div style="padding:48px">' + board_head('B1 · 帮写叠在原文上（只在画布节点生成框；320 浮窗不放）',
            '复用文稿区已有的改写会话与结果条（同一组件、同一状态机、同一组 ✓ ✕），提升到提示词编辑器的公共目录。旧「AI 优化」弹层与它的比较算法同一个 PR 删掉；旧弹层的「说一句想法」变成结果条里的输入框，「应用」变成 ✓，「重新优化」变成 ↻。只有点了才调一次文本模型，打字、失焦、定时器都不调。')
            + '<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:36px 48px">' + flow + '</div>'
            + '<div style="height:44px"></div><div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:36px 48px">' + ''.join(combos) + '</div></div>')
    return page('B1 帮写叠在原文上', 'zh-CN', 1500, 1420, body)

# ================= S1: states + boundary =================
def s1():
    L = T['zh']; E = T['en']
    ref = chip_ref('@' + L['ref'])
    p = ref + L['promptA']
    Q = '<span class="q">/</span><span class="caret"></span>'
    QR = '<span class="q">/雨</span><span class="caret"></span>'
    q_none = ref + L['promptA'] + '<span class="q">/运镜</span><span class="caret"></span>'
    cells = []
    def cell(title, inner):
        cells.append('<div>' + cap(title) + inner + '</div>')
    cell('A · 没有匹配：保留「帮写」一项', host_canvas('L', L, composer(L, q_none, overlay=menu(canvas_rows(L, filtered='none')), overlay_left=228, overlay_top=40), w=620, h=330))
    cell('A · 没配文本模型：工具两项置灰并写原因，提示词照常可选', host_canvas('L', L, composer(L, p + Q, overlay=menu(canvas_rows(L, tool_disabled=True)), overlay_left=228, overlay_top=40), w=620, h=470))
    many = ghead(L['mine']) + ''.join(row(thumb(30 + i * 37), '我的提示词 %03d · 雨夜霓虹变体' % (i + 1), '积水倒影、霓虹招牌、冷蓝主调', sel=(i == 0)) for i in range(8))
    cell('A · 最大数量（我的 500 + 内置 115）：浮层高 ≤ 320，在自己区域里滚', host_canvas('L', L, composer(L, p + QR, overlay=menu(many, maxh=320, scroll=True), overlay_left=228, overlay_top=40), w=620, h=470))
    eng = agent_float('L', E, E['agentDraft'] + Q, overlay=menu(
        ghead(E['skills']) + row(svg(I_CUBE, 16, 1.6), 'Screenwriter · Kasdan three-act scene breakdown with turns', 'Break scenes into three acts and give each a conflict and a turn', sel=True)
        + ghead(E['builtin']) + row(thumb(200), E['b1'], E['b1d']), width=288, footer=E['goLib']), height=430, ov_bottom=150)
    cell('A · 最长英文（320 浮窗）：标题与描述各一行，超出截断，悬停看全', eng)
    cell('B · 失败：一句人话原因 + ↻，原文不动', host_canvas('L', L, composer(L, p, bar=abar(L, 'failed', L['req']), n_state='result'), w=620))
    cell('B · 过期：等结果时改过原文 → 不给 ✓，只给 ↻', host_canvas('L', L, composer(L, ref + '雨夜老街口的定场画面，霓虹与积水，冷色调，电影感十足。', bar=abar(L, 'stale', L['req']), n_state='result'), w=620))
    cell('B · 没配文本模型：条里一句 + 一步「连接模型」', host_canvas('L', L, composer(L, p, bar=abar(L, 'nomodel'), n_state='open'), w=620))
    cell('B · 结果与原文一样：「没有可改的」，不给 ✓', host_canvas('L', L, composer(L, p, bar=abar(L, 'unchanged', L['req']), n_state='result'), w=620))
    cell('B · 空框：结果条要一句想法（沿用旧「留空也能」），没写字前发送灰', host_canvas('L', L, composer(L, '<span style="color:var(--ink40)">' + L['ph'] + '</span>', bar=abar(L, 'idea'), n_state='open'), w=620))
    longp = ref + L['keepA'] + ('<span class="del">霓虹与积水，冷色调。</span><span class="add">远景俯拍，石板路倒映粉蓝霓虹，细雨斜落，冷蓝主调夹暖黄路灯。</span>' * 5)
    longbox = composer(L, longp + '<span style="position:absolute;right:6px;bottom:2px;padding:3px 3px 3px 0;border-radius:999px;background:var(--paper);box-shadow:var(--sh)">' + accept_group(L) + '</span>', bar=abar(L, 'result', L['req']), n_state='result',
                       prompt_box_extra='position:relative;max-height:176px;overflow:hidden;padding-right:8px;')
    cell('B · 最长（2000 字、10 个 @）：提示词区内滚，✓ ✕ 吸在可视区右下，结果条不动', host_canvas('L', L, longbox, w=620))
    body = ('<div style="padding:48px">' + board_head('S1 · 全状态与最大值（边界表对应的图）',
            '上半是 / 浮层：没有匹配、能力不可用、最大数量、最长英文；下半是帮写结果条：失败、过期、没配文本模型、结果与原文一样、空框、最长提示词。会被撑开的地方只用三种让法：折行 → 在自己区域里滚 → 截断（悬停看全），不互相盖。')
            + '<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:36px 48px;align-items:start">' + ''.join(cells) + '</div></div>')
    return page('S1 全状态与最大值', 'zh-CN', 1500, 2290, body)

# ================= Main: overview + decisions =================
def main():
    def tr(cells, head=False):
        tag = 'th' if head else 'td'
        st = 'text-align:left;vertical-align:top;padding:8px 10px;border-bottom:1px solid oklch(0.88 0.005 80);font-size:13px;line-height:1.55'
        if head:
            st += ';font-weight:600;color:oklch(0.40 0.01 80);font-size:12px'
        return '<tr>' + ''.join(f'<{tag} style="{st}">{c}</{tag}>' for c in cells) + '</tr>'
    dec = [
        ['①', 'Agent「/」弹层换成光标处浮层：搜索框 → / 后直接打字；三分类 → 分组头（10-24 拍过的样子）', '<b>换</b>（A2）：一个内核一套键位，焦点不离开输入框', '保留旧弹层只给 Agent：等于两套外壳、两套键盘，违反裁决 1'],
        ['②', 'Agent 底栏「Skill」钮', '<b>在光标处插入 / 并打开同一浮层</b>', '保留它自己的搜索弹层：又多一套'],
        ['③', '帮写结果条要不要「扩写 / 缩短」等预设芯片', '<b>不放</b>：只留一句话输入，留空直接帮写（旧优化弹层也没有芯片）', '放：沿用文稿区那排芯片，多一行、多学一套'],
        ['④', '空框能不能帮写', '<b>能</b>：结果条要一句想法再发（旧优化「留空也能」）', '设计卡 ★1b 原写「空框禁用」：会少一个今天就有的能力'],
        ['⑤', '长提示词（2000 字）时 ✓ ✕ 放哪', '<b>吸在提示词可视区右下</b>，Enter / Esc 在条里始终可用', '只跟在段尾：滚走后得回头找'],
    ]
    art = [
        ['TapNow（同类，同一处）', '图片节点提示词框打 / 开指令菜单：图标 + 名字 + 一句描述；↑↓、Enter 或 Tab 选、Esc 关；条件不满足显示不可用；选中「多机位九宫格」直接开始生成并扣积分', '确认了 / 唤起、键位与不可用态；改了：Nomi 的 / 只插字或开工具，不生成不花钱；不让 Tab 选'],
        ['Runway Enhance prompt', '输入框角一颗按钮，改写后文字留在框里由用户再改再生成', '确认了「点了才改、结果回框里」；改了：Nomi 先叠删线 + 新增，✓ 才写入'],
        ['W3C APG Combobox', '焦点留在输入框，aria-activedescendant 指当前项；Enter 接受、Esc 关', '确认了浮层不抢焦点；Tab 留给焦点移动'],
        ['编辑器库 Suggestion 文档', '一个编辑器可挂多个 Suggestion，各自插件键；新版本由库负责挂载与定位', '改了：@ 的手写定位与 zIndex 60 删掉，交给库（S1 单独升级）'],
        ['代码编辑器行内对话', '选区 + 一句话 → 行内比较，Keep / Undo', '确认了帮写的呈现与文稿区改写同形'],
    ]
    cen = [
        ['画布「AI 优化」弹层', 'B1 ①：B 簇同一位置同一图标，打开结果条', '直接摆'],
        ['旧弹层「说一句想法」输入', '结果条输入框（留空直接帮写）', '直接摆'],
        ['旧弹层「应用」/「重新优化」', '✓（Enter）/ ↻', '直接摆'],
        ['旧弹层里的词级高亮比较', '叠在原文上的删线 + 新增（文稿区同一套）', '直接摆'],
        ['Agent「/」搜索框', '/ 后直接打字', '直接摆'],
        ['Agent「全部 / 技能 / 提示词」分类', '分组头', '直接摆'],
        ['Agent「去 Skill 库」', '浮层底部一行', '直接摆'],
        ['Agent 底栏「Skill」钮', '插入 / 打开同一浮层', '直接摆'],
        ['画布「翻译」按钮', '不变；内部改走同一会话，仍一步撤销、无预览', '直接摆'],
        ['画布「效果 / 提示词库」按钮弹层', '不变（按钮点开的选择器，不是输入中唤起）', '直接摆'],
    ]
    body = ('<div style="padding:48px;display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:48px">'
            '<div>' + board_head('提示词框 · / 浮层与帮写叠在原文上 — 总览', '两张主路径拍板图：A「/ 浮层」（画布节点生成框 + Agent 320 浮窗，同一内核）与 B「帮写叠在原文上」（只在画布节点生成框）。按协调四项裁决出图：按 / 唤起不自动弹；@ 与 / 共用一个浮层、只读本地数据不调模型；320 浮窗不放帮写；「AI 优化」原位换成新帮写、旧弹层同 PR 删。编辑器依赖升级留在 S1 单独提交，本图不涉及。')
            + cap('要你拍板的五项（推荐在中间一列）')
            + '<table style="border-collapse:collapse;width:100%;background:oklch(1 0 0);border-radius:10px">' + tr(['#', '问题', '推荐', '另一选项与代价'], True) + ''.join(tr(r) for r in dec) + '</table>'
            + '<div style="height:28px"></div>' + cap('旧功能去处（清单 functionCensus 同步）')
            + '<table style="border-collapse:collapse;width:100%;background:oklch(1 0 0);border-radius:10px">' + tr(['旧的', '去哪', '摆法'], True) + ''.join(tr(r) for r in cen) + '</table>'
            + '</div><div>' + '<div style="height:118px"></div>' + cap('先例（清单 priorArt 同步；第一条是同类同一处）')
            + '<table style="border-collapse:collapse;width:100%;background:oklch(1 0 0);border-radius:10px">' + tr(['出处', '它怎么做', '对决定的影响'], True) + ''.join(tr(r) for r in art) + '</table>'
            + '<div style="height:28px"></div>' + cap('以前定过什么')
            + note('· 2026-10-24 LibraryPointers（用户按默认全选）：Agent「/」弹层 = 搜索框 + 三分类 + 行脸 + 去 Skill 库。本图改前两样，列为对比项 ①②；行脸与底部入口保留。<br>· 2026-09-25 画布节点生成框定宽 560、钉在节点正下方：不变，结果条在框内、宽度跟框。<br>· 2026-09-11 B 簇纯图标、悬停出名字（node-composer-bar v1.1）：Nomi 钮保持纯图标，名字改「Nomi 帮写」。<br>· #2081 协调四项裁决（2026-12-20）：本图逐条照做。', 620)
            + '<div style="height:28px"></div>' + cap('不在本图')
            + note('· 分镜镜头行：S4 挂同一结果条，另出一张。<br>· 运镜 / 景别 / 光线短语表：今天没有数据来源与主人，/ 浮层不画这组。<br>· 编辑器依赖族升级：S1 单独一个提交，样子不变。', 620)
            + '</div></div>')
    return page('总览 / 浮层与帮写', 'zh-CN', 1600, 1060, body)

files = {
    'Main.dc.html': (main(), 1600, 1060, '00 · 总览与拍板对比项'),
    'A1-slash-canvas.dc.html': (a1(), 1500, 1620, 'A1 · 画布节点生成框 / 浮层（亮暗 × 中英）'),
    'A2-slash-agent.dc.html': (a2(), 1500, 1380, 'A2 · Agent 320 浮窗同一浮层（亮暗 × 中英）'),
    'B1-assist-canvas.dc.html': (b1(), 1500, 1420, 'B1 · 帮写叠在原文上（流程 + 亮暗 × 中英）'),
    'S1-states.dc.html': (s1(), 1500, 2290, 'S1 · 全状态与最大值'),
}
boards = {}
x = 0; y = 0
layout = {'Main.dc.html': (0, 0), 'A1-slash-canvas.dc.html': (1680, 0), 'A2-slash-agent.dc.html': (3260, 0),
          'B1-assist-canvas.dc.html': (0, 1740), 'S1-states.dc.html': (1580, 1740)}
for name, (html, w, h, title) in files.items():
    open(os.path.join(P, name), 'w').write(html)
    bx, by = layout[name]
    boards[name] = {'x': bx, 'y': by, 'w': w, 'h': h, 'title': title}
canvas_path = os.path.join(P, 'canvas.json')
created = datetime.datetime.utcnow().strftime('%Y-%m-%dT%H:%M:%SZ')
if os.path.exists(canvas_path):
    created = json.load(open(canvas_path)).get('createdOnFiles', {}).get('at', created)
json.dump({'v': 3, 'createdOnFiles': {'v': 1, 'at': created}, 'title': 'Nomi 提示词框 · / 浮层与帮写叠在原文上',
           'launch': {'view': 'canvas'}, 'pages': [], 'boards': boards, 'order': list(files.keys()), 'notes': {}, 'designSystems': []},
          open(canvas_path, 'w'), ensure_ascii=False, indent=1)
print('ok', list(files))
