/** 文本节点里字的样子。正文、正在写的字、没换上的字用同一份，写完变成正文时一个像素都不动。 */
export const TEXT_BODY_CLASS_NAME = [
  '[&_.ProseMirror]:outline-none [&_.ProseMirror:focus]:outline-none [&_.ProseMirror:focus-visible]:outline-none',
  // 节点里的字是紧凑的提示词 / 描述，不是创作页那种长文排版：13px / 20px、不限列宽。
  '[&_.ProseMirror]:m-0 [&_.ProseMirror]:min-h-0 [&_.ProseMirror]:max-w-none',
  '[&_.ProseMirror]:text-body-sm [&_.ProseMirror]:leading-5',
  '[&_.ProseMirror]:text-nomi-ink-80 [&_.ProseMirror_p]:mb-0',
  // 拆成多条的结果：编号列表，编号灰、右对齐在一列里；无序列表同一套缩进（符号来自编辑器内核的列表类）。
  '[&_.ProseMirror_ol]:m-0 [&_.ProseMirror_ol]:list-decimal [&_.ProseMirror_ol]:pl-[22px]',
  '[&_.ProseMirror_ul]:m-0 [&_.ProseMirror_ul]:pl-[22px]',
  // 表格：12px 字、每列至少 72px、整张自己横着滚；待办：小一号的勾选框。
  '[&_.ProseMirror_.tableWrapper]:mb-1 [&_.ProseMirror_.tableWrapper]:mt-1.5',
  '[&_.ProseMirror_table]:text-caption [&_.ProseMirror_td]:min-w-[72px] [&_.ProseMirror_th]:min-w-[72px]',
  '[&_.ProseMirror_td]:px-2 [&_.ProseMirror_td]:py-1 [&_.ProseMirror_th]:px-2 [&_.ProseMirror_th]:py-1',
  '[&_.ProseMirror_ul[data-type=taskList]]:pl-0 [&_.ProseMirror_li[data-type=taskItem]]:my-0 [&_.ProseMirror_li[data-type=taskItem]]:gap-1.5',
  '[&_.ProseMirror_li[data-type=taskItem]_input[type=checkbox]]:size-3.5',
  '[&_.ProseMirror_li]:py-0.5 [&_.ProseMirror_li::marker]:text-nomi-ink-40 [&_.ProseMirror_li_p]:m-0',
].join(' ')
