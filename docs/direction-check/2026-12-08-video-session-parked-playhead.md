# Direction Check: Preserve Video Playhead & User-Touched State on `NodeVideoSessionProvider`

- **Date**: 2026-12-08
- **Trigger**: `tests/ux/video-frame-capture.walk.mjs` task `09-user-pause-then-pointer-roundtrip-keeps-the-playhead` failed after background video poster backfill began populating `thumbnailUrl` on video nodes.

## Root Cause
`NodeVideoPlaybackGuard` intentionally unmounts `<DeferredNodeVideo>` (`wantsPlayer` becomes `false`) after `PLAYER_LEAVE_GRACE_MS` (800 ms) whenever the node has a poster, is not selected/hovered/focused, and is paused. However, the user-interacted marker (`userTouchedVideos = new WeakSet<HTMLVideoElement>()`) and the paused `currentTime` lived exclusively on the ephemeral `<video>` DOM node. When the user hovered or clicked back onto the card, a fresh `<video>` element mounted at `0:00.0`, lacked the `userTouchedVideos` marker, and was immediately auto-played muted by `startNodeVideoHoverPreview`.

## Structural Fix (Single Session Owner)
- Keep `userTouched` and `parkedTime` refs inside `NodeVideoSessionProvider` (already keyed by `${node.id}:${node.result?.url}`), surviving `<video>` unmount/remount cycles while keeping GPU decoder release intact.
- Save `parkedTime` on user seek, play/pause, and before player release/unmount in `NodeVideoPlaybackGuard`.
- On `<video>` `loadedmetadata`, when `session.userTouched.current` is true, restore `video.currentTime` to `parkedTime` and call `markNodeVideoUserTouched(video)` so hover preview never hijacks or rewinds the user's parked frame.

## Verification
- Unit regression: `src/workbench/generationCanvas/nodes/nodeVideoPlayback.test.ts` and `src/workbench/generationCanvas/nodes/NodeVideoPlaybackGuard.test.tsx`
- Live Electron walk: `node tests/ux/video-frame-capture.walk.mjs`
