/**
 * 打开「返回尾帧」时，供应商把那张图放在哪。**只登记位置**，怎么读归 tasks/taskResultReading 一处。
 * 画得出这个开关（发送体带 return_last_frame）的供应商必须在这里有一行（lastFrameSources.test 锁住）。
 */
export type LastFrameSource =
  /** 查询结果里的字段路径，按序取第一个有地址的。 */
  | { responsePaths: readonly string[] }
  /** 尾帧是视频内容接口的兄弟地址：把视频地址的路径尾段换掉（查询串里的签名照带）。 */
  | { videoPathSuffix: { from: string; to: string } };

export const LAST_FRAME_SOURCES: Readonly<Record<string, LastFrameSource>> = {
  // Seedance 2.5 查询结果挂在每条视频上；Seedance 2.6 / HappyWan 挂在 result 上（各自的生成文档页）。
  apimart: { responsePaths: ["data.result.videos.0.last_frame_url", "data.result.last_frame_url"] },
  // docs.kie.ai「Get Task Details」：return_last_frame 时 resultJson 里多一个 lastFrameUrl。
  kie: { responsePaths: ["data.resultJson.lastFrameUrl"] },
  // 秘塔 H3：GET …/{taskId}/content 的同签名兄弟接口 …/{taskId}/last-frame。
  metaso: { videoPathSuffix: { from: "/content", to: "/last-frame" } },
};

/** 尾帧在结果上的样子：要了才有这一栏；`url: null` = 要了、这次没拿到（视频照样算成）。 */
export type TaskLastFrame = { url: string | null };
