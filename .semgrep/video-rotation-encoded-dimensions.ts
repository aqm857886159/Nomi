// 规则 video-rotation-encoded-dimensions 的测试夹具

function badNoAutoRotate(filePath: string) {
  // ruleid: video-rotation-encoded-dimensions
  return ['-hide_banner', '-noautorotate', '-i', filePath]
}

function badDirectFfprobe(filePath: string) {
  // ruleid: video-rotation-encoded-dimensions
  return ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,duration', filePath]
}

function badDoubleSwap(stderr: string, size: { width: number; height: number }) {
  // ruleid: video-rotation-encoded-dimensions
  const turned = /rotation of -?(90|270)/.test(stderr)
  // ruleid: video-rotation-encoded-dimensions
  return turned ? { width: size.height, height: size.width } : size
}

declare function probeMediaMetadata(filePath: string): Promise<{ width: number; height: number }>

async function goodProbe(filePath: string) {
  // ok: video-rotation-encoded-dimensions
  return probeMediaMetadata(filePath)
}

function goodDecodeArgs(filePath: string) {
  // ok: video-rotation-encoded-dimensions
  return ['-hide_banner', '-nostats', '-i', filePath]
}
