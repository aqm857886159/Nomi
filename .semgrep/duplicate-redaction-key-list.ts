// 规则 duplicate-redaction-key-list 的测试夹具

// ruleid: duplicate-redaction-key-list
export const RUN_CREATIVE_KEYS = new Set([
  'prompt', 'prompts', 'systemprompt',
  'script', 'scripts', 'customcalldraft',
])

// ruleid: duplicate-redaction-key-list
export const CATALOG_SCRIPT_OR_CONTENT_KEYS = new Set([
  'script', 'scripts', 'customcallscript',
  'prompt', 'prompts', 'screenplay',
])

// ruleid: duplicate-redaction-key-list
export const SECRET_KEYS = new Set(['authorization', 'apiKey', 'cookie'])

// 合法：非脱敏名单的普通字段集合
// ok: duplicate-redaction-key-list
export const UI_TABS = new Set(['canvas', 'storyboard', 'preview'])

// 合法：只有单个词、不是脱敏键表
// ok: duplicate-redaction-key-list
export const PROMPT_ONLY = new Set(['prompt', 'aspect_ratio', 'duration'])
