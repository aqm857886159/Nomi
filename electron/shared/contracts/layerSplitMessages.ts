/** The canvas and the request precheck use the same diagnosis for a connection without a split route. */
export const LAYER_SPLIT_WIRE_MISSING = {
  'zh-CN': '这次没有发出：当前接入的这一家拆不了图层，发出去只会是一次普通改图。请换成能拆图层的模型（如 APIMart 的 Seedream 5.5）。',
  en: "This request was not sent: the provider you are using can't split layers, so it would only run a normal edit. Switch to a model that can split layers (such as Seedream 5.5 on APIMart).",
} as const
