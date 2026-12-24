/**
 * `import logo from '@lobehub/icons-static-svg/icons/x.svg'` 的类型声明（Vite 把它变成一条 URL）。
 *
 * 仓库没有引 `vite/client` 的全局类型（见 rawText.d.ts），所以这类资源导入要自己声明。
 * 要一条 URL 的只声明这一个包的图标目录，不开通配的 `*.svg`；写进代码里的 `?inline` 单独声明在下面。
 */
declare module '@lobehub/icons-static-svg/icons/*.svg' {
  const url: string
  export default url
}

/** `?inline` = 图本身写进代码里（data: 地址），用的时候不走网络。实验室的样张图走这一条。 */
declare module '*.svg?inline' {
  const dataUrl: string
  export default dataUrl
}
