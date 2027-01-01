---
model: seedance 2.0
name: Seedance 2.0
maker: ByteDance
checkedAt: 2027-01-01
headline: Describe the shot and add images, video or audio as references.
description: Watch Seedance 2.0 ads, hear two characters trade lines, copy a prompt and compare costs. See how to get a 4K shot in Nomi.
sources:
  - title: ByteDance model overview
    url: https://seed.bytedance.com/en/seedance2_0
    overview: true
  - title: Seedance 2.0 release
    url: https://seed.bytedance.com/en/blog/official-launch-of-seedance-2-0
    overview: true
  - title: Seedance 1.5 Pro release
    url: https://seed.bytedance.com/en/blog/sound-and-vision-all-in-one-take-the-official-release-of-seedance-1-5-pro
    overview: true
  - title: Example provider settings (APIMart)
    url: https://docs.apimart.ai/en/api-reference/videos/seedance-2-0/generation
cases:
  - title: Change only the foam
    scenario: Put your product photo second. The Mandarin voice says to keep brushing until the foam turns white. Watch how much blue is left when you hear “bái le” (white).
    settings: Made in Nomi · 2.0 Mini · 4 s · 720p source
    prompt: |-
      Vertical clay animation, locked close-up. Match the sink and morning light in image 1. Stand the toothpaste from image 2 in the background, label facing the camera.
      A pale blue toothbrush moves gently back and forth. The blue foam thickens and turns white from the edges inward.
      Only the foam changes color. Keep the tube, its color and its lettering unchanged. A male voice says in Mandarin, “泡沫还蓝，接着刷。白了，才算够。” No captions.
faqs:
  - q: Is Seedance 2.0 free?
    a: Nomi is free to download. Your provider charges for generation. Check the estimate or your provider’s rates before you submit.
  - q: Where can I use it?
    a: In Nomi settings, connect a provider that offers Seedance 2.0. Select the model in the video panel on the canvas.
  - q: How long can one clip be?
    a: Clips run {seconds}. Available lengths vary by provider. Make longer videos by editing separate shots together.
  - q: Which resolutions and aspect ratios can I use?
    a: Available resolutions across providers include {resolution}. The exact options depend on your provider and version. Choose {ratios} or let the frame adapt to the input.
  - q: Does it generate audio?
    a: Yes. It can generate dialogue, ambience and music without an audio reference. Add one to guide the sound or rhythm. Check lip sync and the timing of effects.
  - q: Can I start with text alone?
    a: Yes. Describe the subject, motion and camera position. Change one thing at a time. For a product shot, add a photo and check the label in the result.
  - q: How many references can I add?
    a: The respective limits are {image_ref} images, {video_ref} videos and {audio_ref} audio clips. Pair audio with an image or video.
  - q: Can I use start and end frames with multiple references?
    a: Choose one mode. Use “First & last frame” to set the opening and closing images. Choose “Reference” to guide a character in a photo with motion from a video.
  - q: Is it cheaper with a reference video?
    a: Not necessarily. Some providers bill for the reference as well. Trim unused footage before checking the estimate.
  - q: Can I run it offline?
    a: Projects stay on your computer. Generation needs a connection and sends your prompt and selected files to the provider.
  - q: Did Nomi make these videos?
    a: Nomi made the toothbrush clip with Mini. For every other clip, follow the creator’s name to the original. Ask permission before using someone’s likeness as a reference.
---

## What’s new

ByteDance released Seedance 2.0 on February 12, 2026. Like Seedance 1.5 Pro, it generates video and sound together. You can now combine text, images, video and audio to direct several shots at once.

## What it’s good for

Filming a perfume bottle? Choose “Reference” in Nomi. Use a photo for the bottle and a video to show how the camera should circle it. Add an audio clip if you want the movement to follow a beat.

## Prompting tips

Assign each reference a role, then say which object moves and what should remain unchanged.

## Known limits

Check hands, package edges and lettering after a movement. Carry the same clear reference photo into every shot of a sequence.
