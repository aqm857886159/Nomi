// 「键打给谁 / 输入法在不在组字」只有一个主人：src/design/textEntry.ts（eslint.config.mjs 挂这组选择器）。
// 出过的错：各处手抄输入框选择器，答案互不相同；改名框忘了问组字，打拼音按回车就提前提交。
export const TEXT_ENTRY_OWNER_FILES = ['src/design/textEntry.ts']
export const TEXT_ENTRY_FILES = ['src/**/*.{ts,tsx}']
export const TEXT_ENTRY_IGNORES = ['src/**/*.test.{ts,tsx}', 'src/**/__tests__/**', 'src/devlab/**', ...TEXT_ENTRY_OWNER_FILES]

const COPY_SELECTOR = 'input\\s*,\\s*textarea|textarea\\s*,\\s*input'
const TEXT_INPUT_JSX = '/^(input|textarea|DesignTextInput|TextInput|Textarea)$/'

export const TEXT_ENTRY_SELECTORS = [
  ...[
    "MemberExpression[property.name='isComposing']",
    'Literal[value=229]',
  ].map((selector) => ({ selector, message: '问输入法是否组字用 design/textEntry 的 isImeComposing(event)。' })),
  ...[
    "MemberExpression[property.name='isContentEditable']",
    `Literal[value=/${COPY_SELECTOR}/]`,
    `TemplateElement[value.raw=/${COPY_SELECTOR}/]`,
  ].map((selector) => ({ selector, message: '判「键是不是打给输入框」用 design/textEntry 的 isShortcutTextTarget / isTextEntryTarget，别手抄选择器。' })),
  {
    selector: `JSXOpeningElement[name.name=${TEXT_INPUT_JSX}] > JSXAttribute[name.name=/^onKeyDown/] BinaryExpression[right.value='Enter']`,
    message: "文字框上的回车 / Esc 用 design/textEntry 的 textEntryKey(event) === 'submit' / 'cancel'（组字中的回车不算提交）。",
  },
]
