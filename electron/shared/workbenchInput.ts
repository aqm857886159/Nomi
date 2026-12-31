// Input attachment identities shared by the workbench store and the desktop asset boundary.
/** Untrusted renderer claim. Main resolves every other attachment field. */
export type ProjectAgentAttachmentClaim = Readonly<{
  assetId: string;
  version: number;
}>;

export type ProjectAgentAttachmentRef = Readonly<{
  assetId: string;
  contentHash: string;
  version?: number;
  /** Immutable display snapshot. Asset identity remains assetId + contentHash. */
  display?: Readonly<{
    url: string;
    fileName: string;
    contentType: string;
    sizeBytes: number;
    kind: "image" | "file";
  }>;
}>;

/**
 * 一个附件解出来的结果。解不出是一种**结果**，不是异常：同一份 claim 既会用在「这次要发的」上，也会用在
 * 「以前发过的」上，只有前者有资格因此停下——由各自的调用方决定，解析这一层不替它们决定。
 * `gone` = 索引读通了、里面没有它；`unread` = 索引或文件没读成，不知道它还在不在。
 */
export type ProjectAgentAttachmentResolution =
  // 历史与消息组装只读展示字段。需要内容身份的调用另做流式校验，完整 Ref 仍必须带哈希。
  | (Omit<ProjectAgentAttachmentRef, "contentHash"> & Readonly<{ contentHash?: string; missing?: undefined }>)
  | Readonly<ProjectAgentAttachmentClaim & { missing: "gone" | "unread" }>;
