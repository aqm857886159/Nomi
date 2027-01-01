---
model: seedance 2.0
name: Seedance 2.0
maker: ByteDance
checkedAt: 2027-01-01
headline: Describe the shot and add images, video or audio as references.
description: Watch Seedance 2.0 in product ads and action shots. Copy a prompt, compare APIMart prices with Kling 3.0 and Seedance 2.5, and find 4K in Nomi.
sources:
  - title: Official demos with sound
    url: https://seed.bytedance.com/en/seedance2_0
    overview: true
  - title: 2.0 release
    url: https://seed.bytedance.com/en/blog/official-launch-of-seedance-2-0
    overview: true
  - title: 1.5 Pro release
    url: https://seed.bytedance.com/en/blog/sound-and-vision-all-in-one-take-the-official-release-of-seedance-1-5-pro
    overview: true
  - title: APIMart API reference
    url: https://docs.apimart.ai/en/api-reference/videos/seedance-2-0/generation
cases:
  - title: Change only the foam
    scenario: Put your product photo second. Specify what moves and which details on the label must stay put.
    settings: Made in Nomi · 2.0 Mini · 4 s · 720p source
    prompt: |-
      Vertical clay animation, locked close-up. Match the sink and morning light in image 1. Stand the toothpaste from image 2 in the background, label facing the camera.
      A pale blue toothbrush moves gently back and forth. The blue foam thickens and turns white from the edges inward.
      Only the foam changes color. Keep the tube, its color and its lettering unchanged. No captions.
faqs:
  - q: Is Seedance 2.0 free?
    a: Nomi is free to download. Your provider charges for generation. Check the estimate before you submit.
  - q: Where can I use it?
    a: Connect APIMart in Nomi settings, then choose Seedance 2.0 in the video panel on the canvas.
  - q: How long can one clip be?
    a: APIMart supports {seconds} per generation. Make longer videos by editing separate shots together.
  - q: Which resolutions and aspect ratios can I use?
    a: Standard supports {resolution} on APIMart. Fast and Mini go up to 720p. Choose {ratios} or let the frame adapt to the input.
  - q: Does it generate audio?
    a: Yes. It can generate dialogue, ambience and effects. Check lip sync and timing. For instance, does the fizz start when the can opens?
  - q: Can I start with text alone?
    a: Yes. Describe the subject, motion and camera position. Change one thing at a time. For a product shot, add a photo and check the label in the result.
  - q: How many references can I add?
    a: The respective limits are {image_ref} images, {video_ref} videos and {audio_ref} audio clips. Pair audio with an image or video.
  - q: Can I use start and end frames with multiple references?
    a: Choose one mode. Use “First & last frame” to set the opening and closing images. Choose “Reference” to guide a character in a photo with motion from a video.
  - q: Is it cheaper with a reference video?
    a: Not necessarily. The reference adds to the bill too. Trim unused footage before checking the estimate.
  - q: Can I run it offline?
    a: Projects stay on your computer. Generation needs a connection and sends your prompt and selected files to the provider.
  - q: Did Nomi make these videos?
    a: Nomi made the toothbrush clip with Mini. For every other clip, follow the creator’s name to the original. Ask permission before using someone’s likeness as a reference.
---

## What’s new

ByteDance released Seedance 2.0 on February 12, 2026. Like Seedance 1.5 Pro, it generates video and sound together. You can now combine text, images, video and audio to direct several shots at once.

## What it’s good for

Filming a perfume bottle? Choose “Reference” in Nomi. Use a photo for the bottle and a video to show how the camera should circle it. Add an audio clip to set the pace.

## Prompting tips

Assign each reference a role, then say which object moves and what should remain unchanged.

## Known limits

Check hands, package edges and lettering after a movement. Carry the same clear reference photo into every shot of a sequence.
