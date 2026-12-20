function urls(value: unknown): string[] {
  const input = Array.isArray(value) ? value : [value];
  return input.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

export function mediaContent(type: "image_url" | "video_url" | "audio_url", role: string, value: unknown): Record<string, unknown>[] {
  return urls(value).map((url) => ({ type, [type]: { url }, role }));
}

export function minimaxContent(body: Record<string, unknown>, prompt: string) {
  const frames = [
    ...mediaContent("image_url", "first_frame", body.first_frame_url),
    ...mediaContent("image_url", "last_frame", body.last_frame_url),
  ];
  const references = [
    ...mediaContent("image_url", "reference_image", body.reference_image_urls),
    ...mediaContent("video_url", "reference_video", body.reference_video_urls),
    ...mediaContent("audio_url", "reference_audio", body.reference_audio_urls),
  ];
  return { frames, references, content: [{ type: "text", text: prompt }, ...frames, ...references] };
}
