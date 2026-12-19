# Sequential desktop baseline

Run `pnpm run build` and `node scripts/measure-w1-1-a4-desktop-baseline.mjs`.
An isolated desktop used the real composer, tool handlers, storage and renderer. A guarded loopback server supplied 30 deterministic streaming responses at $0.
Ten batches read the canvas, timeline, script and model catalog. Five paired a script read with an automated click on a question card. Approval times reflect automation speed.
Every persisted batch passed desktop validation and reached peak execution concurrency 1. The trace view matched the session notes.

Nearest-rank percentiles in milliseconds. Queue samples are per submission, model samples per request and tool phases per call. Port includes only observed round trips. Visibility measures main publication to main receipt after a renderer frame. Port can overlap other phases.
The span union covers preparation through result persistence. The critical path spans first preparation to last persistence, including scheduling gaps.

| Metric | n | P50 | P95 |
| --- | ---: | ---: | ---: |
| queue | 15 | 5 | 242 |
| model | 30 | 8.879 | 15.59 |
| prepare | 50 | 0.037 | 0.223 |
| approval | 50 | 0.152 | 530.346 |
| execute | 50 | 11.613 | 33.04 |
| port | 35 | 9.148 | 29.952 |
| finalize | 50 | 0.548 | 1.088 |
| visible | 50 | 17.363 | 44.357 |
| executeUnionMs | 15 | 72.2 | 86.555 |
| totalSpanUnionMs | 15 | 79.91 | 602.878 |
| criticalPathMs | 15 | 80.187 | 602.995 |
