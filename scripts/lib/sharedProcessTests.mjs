// 哪份单测可以和别的文件共用一个进程（`isolate: false`，不逐个重载模块），由文件内容自己判，不手写名单。
// 共用进程时模块只加载一次，所以「改过进程里别人看得见的东西」的文件必须各开各的：下面任一类命中就单独跑。
// 判错方向是安全的：多判进来只是少省一点时间；漏判会表现为别的文件时红时绿，那就在这里把那一类加上。

const OWN_PROCESS_PATTERNS = {
  // 换掉模块或对象上的东西
  mock: /\bvi\.(mock|doMock|unmock|doUnmock|hoisted|resetModules|spyOn)\b/,
  // 改全局、环境变量、进程状态
  global: new RegExp([
    String.raw`\bvi\.(stubGlobal|stubEnv)\b`,
    String.raw`\b(globalThis|global|window|process\.env)(\.\w+|\[[^\]\n]+\])+\s*(=(?![=>])|\+=|\?\?=|\|\|=)`,
    String.raw`\b(globalThis|global|window|process)\b[^\n=]{0,80}\bas\b[^\n]{0,120}\)(\.\w+|\[[^\]\n]+\])\s*=(?![=>])`,
    String.raw`\bdelete\s+\(?(globalThis|global|window|process\.env)`,
    String.raw`defineProperty\(\s*(globalThis|global|window|process|Date|Math|navigator|document)\b`,
    String.raw`\b(Date\.now|Math\.random|console\.\w+|performance\.now)\s*=(?![=>])`,
    String.raw`\bObject\.assign\(\s*(globalThis|window|process\.env)`,
    String.raw`process\.chdir`,
    String.raw`@vitest-environment`,
  ].join('|')),
  // 假时钟
  clock: /\bvi\.(useFakeTimers|setSystemTime)\b/,
  // 写模块级单例（界面状态仓、带「测试用复位口」的登记表）
  singleton: /\.(setState|getState)\(|\b\w*(ForTest|ForTests|__reset\w*)\(/,
}

/** 命中的类别；空数组 = 可以共用进程。 */
export function ownProcessReasons(source) {
  return Object.entries(OWN_PROCESS_PATTERNS).filter(([, pattern]) => pattern.test(source)).map(([reason]) => reason)
}
