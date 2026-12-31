// 画面对照的唯一容差。两版在同一台机器、同一个浏览器里拍，Playwright 已等到连续两帧一致才比，
// 本来就不该有差；40 个像素只留给字形边缘。偶发超出时先看差异图找原因，不改这里。
// 对照时本文件和 spec 一起拷进改前、改后两棵树（localRelative.mjs 的 captureScripts）。
export const pairTolerance = { threshold: 0.05, maxDiffPixels: 40 }
