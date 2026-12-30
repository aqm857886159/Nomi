export const MIN_TRIM_DURATION_MS = 100;
export const trimMilliseconds = (seconds: number): number => Math.round(seconds * 1000);
export const trimDurationMs = (start: number, end: number): number => trimMilliseconds(end) - trimMilliseconds(start);
