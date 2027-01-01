---
model: seedance 2.0
name: Seedance 2.0
maker: ByteDance
checkedAt: 2027-01-01
headline: Start with a product photo, borrow movement from a video and add dialogue or ambient sound.
description: Watch Seedance 2.0 in product ads and action shots. Copy a prompt, compare APIMart prices with Kling 3.0 and Seedance 2.5, and find 4K in Nomi.
sources:
  - title: ByteDance demos
    url: https://seed.bytedance.com/en/seedance2_0
  - title: APIMart API reference
    url: https://docs.apimart.ai/en/api-reference/videos/seedance-2-0/generation
  - title: ByteDance model notes
    url: https://seed.bytedance.com/en/blog/official-launch-of-seedance-2-0/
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
  - q: Which resolutions can I use?
    a: Standard supports {resolution} on APIMart. If the options stop at 720p, check whether Fast or Mini is selected.
  - q: Does it generate audio?
    a: Yes. It can generate dialogue, ambience and effects. Check lip sync and sound cues against the action.
  - q: Can I start with text alone?
    a: Yes. Describe the subject, motion and camera position. Add a photo when the product needs to look exact.
  - q: How many references can I add?
    a: The respective limits are {image_ref} images, {video_ref} videos and {audio_ref} audio clips. Pair audio with an image or video.
  - q: Can I use start and end frames with multiple references?
    a: These are separate modes. Choose start and end frames to lock the opening and closing images.
  - q: Is it cheaper with a reference video?
    a: Not necessarily. The reference adds to the bill too. Trim unused footage before checking the estimate.
  - q: Can I run it offline?
    a: Projects stay on your computer. Generation needs a connection and sends your prompt and selected files to the provider.
  - q: Did Nomi make these videos?
    a: The video excerpts are by the credited creators. Follow their names to the originals. The toothbrush clip comes from a Nomi film made with Mini.
---

## What’s new

Use images for appearance, video for movement and audio for timing. Give each reference a specific job.

## What it’s good for

Try a product close-up with fixed lighting, packaging and camera position. Give the subject one action to perform.

## Prompting tips

Assign each reference a role, then say which object moves and what should remain unchanged.

## Known limits

Check hands, package edges and lettering after a movement. Carry the same clear reference photo into every shot of a sequence.
