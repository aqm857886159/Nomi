/**
 * 渲染层不引 `vite/client` 的全局类型（见 src/rawText.d.ts），所以 `import.meta.glob` 要自己声明。
 * 只声明官网演示用到的这一种形状：eager + `?url`，拿回「路径 → 打包后的地址」。
 */
interface ImportMeta {
  glob(pattern: string, options: { eager: true; query: '?url'; import: 'default' }): Record<string, string>
}
