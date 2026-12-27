# 方向检查：预览里的字和成片里的字只有一份画法

**这一处的全图在哪**：成片一侧是 `src/workbench/timeline/textOverlayCanvas.ts` 的 `drawTextBox`，数在 `src/workbench/timeline/textLayout.ts`（登记为 `timeline-text-overlay`）。主进程的 `electron/export/ffmpegTextOverlayGraph.ts` 只把画好的整幅透明图叠上去，不排字。

## 0. 一句话根因

预览让网页自己排了一遍字，导出让画布排一遍：两边只共用了字号和限宽这几个数，断行、居中、底条、描边各算各的。

## 1. 字幕样子那次（#282）为什么还留下两份画法

#282 把五种字幕样子画进画布，同时为了「老项目一个像素不变」保留了原来的网页预览：只有带样子的字幕走画布，标题卡和没带样子的老字幕仍走网页（代码里的注释是「原文件保留原 DOM 像素」）。它保住的是**预览**的旧像素，而老项目真正要守的是**成片**的像素，这两个从来就不一样：

| 症状 | 原因 |
|---|---|
| 预览两行、成片一行 | 绝对定位的文字框左边界在画面中线，网页按「只剩一半宽」折行 |
| 标题卡颜色、底条、边距和成片不同 | 网页那份用自己的内边距、边框和字色 |
| 打字时看到的不是成片 | 输入框按网页规则折行 |

没拦住的那一步是类型和出口：画布层和网页层在同一个组件里按 `clip.style === 'caption' && clip.look` 分两路，任何新样子、新改动都可以只改一路，测试也只覆盖画布那一路。

## 2. 这次怎么让第二份写不出来

- 预览层（`src/workbench/preview/PreviewTextLayer.tsx`）里看得见的字**只**来自 `drawTextBox`，不分样子、不分标题和字幕；网页元素只拿到量出来的宽高，用来接点击和拖动。
- 排版的数（断行、内边距、行高、框的宽高）只在 `textLayout.ts` 的 `layoutTextBlock` 算一次，画和量都问它。
- 登记主人 `docs/engineering/concept-owners/preview.text-layout.json`：主人之外再引用排版原料（`resolveTextBox`、`wrapTextToWidth`）由概念门岗拦下（试过：在预览里引一次，门岗红）。它拦不住从零另写一套网页排版，那要靠走查。
- 断行规则只有 `wrapTextToWidth` 一处。同一次里加了一条：末行只剩一两个字时，行数不变、把上面几行的字匀下来（浏览器 `text-wrap: balance` 的做法，画布上没有现成的，按同样办法二分限宽）；匀行时中日文只断在词和词之间，分词用浏览器自带的 `Intl.Segmenter`，不带词表。

## 归类表：这一处同类的坏结果

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `b6d09166f6` 字幕样子（#282） | 只把带样子的字幕接到画布，标题和老字幕仍由网页排 | 同一段字两个画法 |
| 本次：预览两行、成片一行 | 网页的文字框只有半个画面宽 | 同上 |
| 本次：打字时的断行与成片不同 | 输入框自己排、自己显示 | 同上 |

同目录近期其他修复（播放、时钟、转场）是舞台的另一些事，和排字无关，这里不并类。

铁律对应：⑫ 点了=以为的（预览里看到什么，导出就是什么）；⑩、⑪ 不适用。

## 什么会证明这次判断错了

| 出现什么就算判断错了 | 谁来发现 |
|---|---|
| 同一帧的预览和成片墨迹范围差超过 3px | `tests/ux/one-text-layout.walk.mjs` |
| 预览目录里再出现按字号和限宽另排一遍的代码 | 概念主人检查（`preview.text-layout`） |

靶子独立性：走查和实现同一条线写的；它在改动前的主干上是红的（预览两行、成片一行）。成片帧指纹改前改后相同，例外只有末行剩一两个字、被重新匀过的那几句。

## 5. 这一整块归谁（P0）

这一整块：画面上叠的字怎么排、怎么画（登记 `timeline-text-overlay`；舞台本身是 `preview-media-stage`）
归谁：我们唯一的主人 `src/workbench/timeline/textLayout.ts:1`（数与断行）和 `src/workbench/timeline/textOverlayCanvas.ts:1`（落笔），落笔用浏览器的 Canvas 2D 文字接口 https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D/fillText
我们哪里绕开了它：`src/workbench/preview/TimelinePreview.tsx:1` 旧版用网页元素另排了标题和老字幕（本次删除）

成熟实现对照：[tldraw](https://github.com/tldraw/tldraw) 让浏览器当唯一排版者、导出照抄量出来的矩形；[Excalidraw](https://github.com/excalidraw/excalidraw) 自写换行去对齐输入框。共同点是只让一方决定断行。我们的决定者必须是导出那支笔，所以保留自写的 `wrapTextToWidth`。`timeline-text-overlay` 现在不换库的原因：换库会整批改掉老项目成片的断点；库能逐字复现现有断行时再换。`preview-media-stage` 这次只删不加舞台能力。

## 6. 三条路

| 选项 | 做什么 | 代价 | 同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 给网页那份补宽度、内边距、字色 | 小 | 会：断行规则仍是两套 | 下次改描边又分叉 | 否 |
| 换一种做法 | 预览直接画成片那一张，网页只做点击和输入；本次由本线做完 | 中 | 不会 | 光标个别情况差一个字 | 是 |
| 换排版库 | 引入按浏览器规则断行的库 [chenglou/pretext](https://github.com/chenglou/pretext)，两边一起换 | 大 | 不会 | 老项目成片断点会变 | 否 |
| 删掉 | 删网页那份排字（并入"换一种做法"） | 无 | 不会 | 无 | 是 |

## 7. 用户要权衡的核心

预览跟着成片走。老项目成片只有末行剩一两个字的那几句会重新断，别的不变。代价是打字时光标在带标点的长句上可能差一个字。

## 4b. 打字时的光标

看得见的字由画布画，输入框只接键盘、输入法和光标，字本身透明（选中时也透明）。纯中文时输入框逐字断，和画布一致；带英文时按网页的整词断。

## 特征测试清单

- `tests/ux/one-text-layout.walk.mjs`：三种字、三种画幅，预览和成片叠起来比；打字改字后再比一次；缩窗口、播放、拖动、缩放、换画幅后断行不变；旧项目的字比前后。
- `src/workbench/timeline/textOverlayCanvas.test.ts`：画布断行与 `wrapTextToWidth` 一致。
