// 「哪些文件引用了界面文案」只在这里判。键引用检查（check-i18n-key-refs.ts）用它挑要解析的文件，
// 推送前快检（pre-push-gate-inputs.mjs）用它决定要不要跑整道 check:i18n：检查会看的文件，快检不会挑漏。

/** 产品里会引用文案键的源码：不算测试，也不算词典自己。 */
export function isCopySource(file) {
  return /^src\/.+\.tsx?$/.test(file)
    && !file.includes('/__tests__/')
    && !/\.(?:test|spec|stories)\.tsx?$/.test(file)
    && file !== 'src/i18n/resources.ts'
    && !file.startsWith('src/i18n/locales/')
}

/** 三种引用写法：t(…)、'i18n:…'、satisfies TranslationKey。只是粗筛，认不认得出键由语法树说了算。 */
export const hasCopyReference = (source) => /\bt\s*[(<?!]|['"`]i18n:|\bTranslationKey\b/.test(source)
