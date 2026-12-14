#!/usr/bin/env bash
# 生成 W-FFMPEG611 对照用的同一份真素材（只生成一次，两边共用，SHA-256 记录在案）
# 注意：ffmpeg 是原生 Windows 程序，路径必须是 C:/... 形式，不能用 MSYS 的 /c/...
set -euo pipefail
T="<工作目录>"
FF="$T/tools/ffmpeg.exe"
OUT="$T/fixtures"
mkdir -p "$OUT"

"$FF" -hide_banner -loglevel error -y -f lavfi -i "testsrc2=s=1920x1080:r=30:d=15" \
  -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=15" \
  -c:v libx264 -preset veryfast -crf 20 -pix_fmt yuv420p -c:a aac -b:a 128k -shortest "$OUT/clipA.mp4"

"$FF" -hide_banner -loglevel error -y -f lavfi -i "smptebars=s=1920x1080:r=30:d=15" \
  -f lavfi -i "sine=frequency=880:sample_rate=48000:duration=15" \
  -vf "hue=h=90:s=1.2" \
  -c:v libx264 -preset veryfast -crf 20 -pix_fmt yuv420p -c:a aac -b:a 128k -shortest "$OUT/clipB.mp4"

"$FF" -hide_banner -loglevel error -y -f lavfi -i "testsrc2=s=1920x1080:r=30:d=10" \
  -f lavfi -i "sine=frequency=330:sample_rate=48000:duration=10" \
  -c:v libx265 -preset veryfast -pix_fmt yuv420p10le -x265-params log-level=error \
  -c:a aac -b:a 128k -shortest -tag:v hvc1 "$OUT/hevc10.mp4"

rm -rf "$T/concat"; mkdir -p "$T/concat"
i=0
for c in red green blue yellow cyan magenta white black; do
  "$FF" -hide_banner -loglevel error -y -f lavfi -i "color=c=$c:s=1280x720:r=30:d=2" \
    -c:v libx264 -preset veryfast -crf 18 -pix_fmt yuv420p "$T/concat/seg$i.mp4"
  i=$((i+1))
done
: > "$T/concat/list.txt"
for f in "$T/concat"/seg*.mp4; do printf "file '%s'\n" "$f" >> "$T/concat/list.txt"; done
"$FF" -hide_banner -loglevel error -y -f concat -safe 0 -i "$T/concat/list.txt" -c copy "$OUT/cuts8.mp4"

echo "=== SHA-256 ==="
sha256sum "$OUT"/*.mp4
echo "=== 规格 ==="
for f in "$OUT"/*.mp4; do
  echo "-- $(basename "$f")"
  "$T/tools/ffprobe.exe" -v error -show_entries format=duration,size -show_entries stream=codec_name,width,height,pix_fmt,avg_frame_rate -of default=nw=1 "$f" | head -12
done
