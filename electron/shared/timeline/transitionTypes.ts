/** 预览与导出都支持的转场，顺序也是选择器的顺序。 */
export const TRANSITION_TYPES = ["cut", "dissolve", "fade"] as const;
export type TimelineTransitionType = (typeof TRANSITION_TYPES)[number];
export const isTimelineTransitionType = (value: unknown): value is TimelineTransitionType =>
  TRANSITION_TYPES.some((type) => type === value);
