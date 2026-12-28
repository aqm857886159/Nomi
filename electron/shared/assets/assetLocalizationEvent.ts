/**
 * 素材本地化与导入（IPC 通道 `nomi:assets:localization-started`）。
 *
 * 主进程与渲染层共读的中立契约。
 * - 生成结果本地化：只发一次、不带 bytes = 开始的信号。
 * - 节点导入：在拷贝流上连发，带 `copiedBytes`/`totalBytes`，预览就绪时补发。
 *   `phase` 说的是「这一刻在干什么」——比例只覆盖搬字节那一段，它前后各有一段真实耗时
 *   （前面读文件头/ffprobe/转码，后面哈希/落库/认领预览）。少了它，用户先看见一张不动的卡，
 *   再看见一个停在 100% 还转着的圈（2026-09-17，W-08）。
 * 以上按 projectId + nodeId 认领。无节点的原生文件导入仅发给发起方，见 AssetRequestProgress。
 */
export type AssetLocalizationEvent = {
  projectId: string;
  nodeId: string;
  copiedBytes?: number;
  totalBytes?: number;
  previewUrl?: string;
  requestId?: string;
  ratio?: number;
  width?: number;
  height?: number;
  durationSeconds?: number;
  /**
   * 导入的哪一段。省略 = 老版本主进程（渲染层按 `copying` 对待，行为不变）。
   * · `preparing` 一个字节都还没搬（读头、ffprobe）
   * · `converting` 正在换容器或重编码，比例来自 ffmpeg 的已转时长 / 总时长
   * · `copying`   正在搬字节，比例有意义
   * · `finalizing` 字节搬完了，还在做哈希 / 落库 / 认领预览——**比例已经是 1，但事情没完**
   */
  phase?: "preparing" | "converting" | "copying" | "finalizing";
};

/** 按 projectId + requestId 认领。只在复制或转码时给阶段比例，完成由 invoke 回执决定。
 * 仅补发一次内联派生图；不带 copiedBytes，避免旧节点订阅者登记空节点。 */
export type AssetRequestProgress = AssetLocalizationEvent & {
  nodeId: "";
  requestId: string;
  phase: NonNullable<AssetLocalizationEvent["phase"]>;
  totalBytes: number;
  copiedBytes?: never;
};
