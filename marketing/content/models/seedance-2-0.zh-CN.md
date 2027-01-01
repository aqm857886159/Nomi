---
model: seedance 2.0
name: Seedance 2.0
maker: 字节跳动
checkedAt: 2027-01-01
headline: 用产品照定外观，用视频交代动作，再配上对白和环境声。
description: 看 Seedance 2.0 的香水广告、品牌片和动作短片，复制一段产品提示词。对比标准版、Fast 与 Mini 的清晰度，查 APIMart 价格和 Nomi 中的 4K 设置。
sources:
  - title: 字节跳动官方演示
    url: https://seed.bytedance.com/en/seedance2_0
  - title: APIMart 接口与参数
    url: https://docs.apimart.ai/en/api-reference/videos/seedance-2-0/generation
  - title: 字节跳动模型说明
    url: https://seed.bytedance.com/en/blog/official-launch-of-seedance-2-0/
cases:
  - title: 只让泡沫变白
    scenario: 把你的产品照放在第二张。写清楚什么要动，包装上哪些字要留住。
    settings: Nomi 自制片静帧 · 2.0 Mini · 4 秒 · 720p
    prompt: |-
      竖屏黏土定格动画，固定特写。沿用图 1 的洗手台和清晨窗光。图 2 的牙膏立在后面，标签正对镜头。
      浅蓝色牙刷轻轻来回移动。刷毛上的蓝色泡沫逐渐变密，从边缘向中心褪成白色。
      只有泡沫变色。牙膏管的颜色、形状和文字保持不变。不要加字幕。
faqs:
  - q: Seedance 2.0 免费吗？
    a: Nomi 可以免费下载，视频生成由你接入的服务商收费，提交前可以查看预计费用。
  - q: 在哪里可以用？
    a: 在 Nomi 的设置里接入 APIMart，再到画布的视频生成面板选择 Seedance 2.0。
  - q: 一次能生成多长的视频？
    a: 通过 APIMart 一次可生成 {seconds}，更长的片子可以分镜制作后剪接。
  - q: 最高能选多清楚？
    a: APIMart 标准版提供 {resolution}，如果只看到 720p，检查是否选了 Fast 或 Mini。
  - q: 可以生成声音吗？
    a: 可以同时生成对白、环境声和音效，交片前要核对口型和动作发生的时刻。
  - q: 可以只写文字，不给图片吗？
    a: 可以，先交代主体、动作和镜头位置，产品外观必须准确时再加参考图。
  - q: 全能参考能放多少素材？
    a: 图片、视频和音频分别最多 {image_ref} 张、{video_ref} 段和 {audio_ref} 段，音频要搭配图片或视频。
  - q: 首尾帧和全能参考可以一起用吗？
    a: 这两种模式分开选择，需要固定开头和结尾时选首尾帧。
  - q: 上传参考视频能省钱吗？
    a: 不一定，虽然适用的单价更低，但参考视频的长度也计入费用，先剪掉用不到的部分。
  - q: 可以在本机离线生成吗？
    a: 项目保存在本机，生成需要联网，提示词和选中的素材会发给服务商。
  - q: 页面上的作品是 Nomi 拍的吗？
    a: 首屏和各用途的片段来自署名创作者，点作者名能看原帖，牙刷静帧来自 Nomi 用 Mini 制作的短片。
---

## 新在哪

图片交代外观，视频交代动作，音频交代节奏。上传前给每份参考分配一个任务。

## 适合做什么

从产品特写开始，把包装、机位和光线固定，只给镜头安排一个动作。

## 提示词要点

先说清楚每一张参考图管什么，再写哪个物体移动、什么保持原样。

## 已知限制

动作完成后逐帧检查手指、瓶身轮廓和小字。需要跨镜接续时，为每一镜保留同一张清晰的参考图。
