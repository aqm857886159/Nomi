/** 随项目带来的一段对话，写进项目自己的会话文件。 */
export type BundledTurn = { readonly role: 'user' | 'assistant'; readonly text: string };
export type SeedBundledConversation = (options: {
  projectDir: string; laneName: string; turns: readonly BundledTurn[];
}) => Promise<void>;
