---
model: seedance 2.0
name: Seedance 2.0
maker: 字节跳动
checkedAt: 2027-01-01
headline: 用文字安排镜头，用图片、视频和音频做参考。
description: 看 Seedance 2.0 的香水广告、品牌片和动作短片，复制一段产品提示词。听一段双人对白，对比标准版、Fast 与 Mini 的清晰度和费用，找到 Nomi 中的 4K 设置。
sources:
  - title: 字节跳动模型说明
    url: https://seed.bytedance.com/zh/seedance2_0
    overview: true
  - title: Seedance 2.0 发布说明
    url: https://seed.bytedance.com/zh/blog/official-launch-of-seedance-2-0
    overview: true
  - title: Seedance 1.5 Pro 发布说明
    url: https://seed.bytedance.com/zh/blog/sound-and-vision-all-in-one-take-the-official-release-of-seedance-1-5-pro
    overview: true
  - title: 接入示例的参数来源（APIMart）
    url: https://docs.apimart.ai/en/api-reference/videos/seedance-2-0/generation
cases:
  - title: 只让泡沫变白
    scenario: 把你的产品照放在第二张。听到旁白里的「白了」时，看看刷头上还剩多少蓝色。
    settings: Nomi 自制 · 2.0 Mini · 4 秒 · 原片 720p
    prompt: |-
      竖屏黏土定格动画，固定特写。沿用图 1 的洗手台和清晨窗光。图 2 的牙膏立在后面，标签正对镜头。
      浅蓝色牙刷轻轻来回移动。刷毛上的蓝色泡沫逐渐变密，从边缘向中心褪成白色。
      只有泡沫变色。牙膏管的颜色、形状和文字保持不变。男声旁白说「泡沫还蓝，接着刷。白了，才算够。」不要加字幕。
faqs:
  - q: Seedance 2.0 免费吗？
    a: Nomi 可以免费下载，生成费用由你接入的服务商收取。提交前查看预估费用，或向服务商核对单价。
  - q: 在哪里可以用？
    a: 在 Nomi 的设置里连接提供 Seedance 2.0 的服务商，再到画布的视频生成面板选这个模型。
  - q: 一次能生成多长的视频？
    a: 一次可生成 {seconds}，可选时长因服务商而异。更长的片子可分镜制作后剪接。
  - q: 支持哪些清晰度和画幅？
    a: 各服务商提供的清晰度合计有 {resolution}，可选项取决于服务商和版本。固定画幅有 {ratios}，也可选自适应。
  - q: 可以生成声音吗？
    a: 可以。即使没上传音频，也能生成对白、环境声和音乐。上传音频是为了示范你想要的声音或节奏。交片前核对口型和音效的时机。
  - q: 可以只写文字，不给图片吗？
    a: 可以。先说清主体、动作和机位，每次只改一个条件。产品外观很重要时，加一张参考图，再检查包装上的字。
  - q: 全能参考能放多少素材？
    a: 图片、视频和音频分别最多 {image_ref} 张、{video_ref} 段和 {audio_ref} 段，音频要搭配图片或视频。
  - q: 首尾帧和全能参考可以一起用吗？
    a: 两种模式分开选。要指定开头和结尾，选首尾帧。要让照片里的人跟着一段视频做动作，选全能参考。
  - q: 上传参考视频能省钱吗？
    a: 不一定。有些服务商会把参考视频的时长也计入费用，先剪掉用不到的部分再核对报价。
  - q: 可以在本机离线生成吗？
    a: 项目保存在本机，生成需要联网，提示词和选中的素材会发给服务商。
  - q: 页面上的作品是 Nomi 拍的吗？
    a: 牙刷片段由 Nomi 用 Mini 制作。其他作品来自署名创作者，点作者名能看原帖。用真人照片做参考前，先取得本人同意。
---

## 新在哪

Seedance 2.0 是字节跳动于 2026 年 2 月 12 日发布的 AI 视频模型。Seedance 1.5 Pro 已能一起生成画面和声音。2.0 还能把文字、图片、视频和音频放在一起作参考，一次生成多个镜头。

## 适合做什么

想让镜头绕着香水瓶转一圈？在 Nomi 里选「全能参考」，用产品照定瓶身外观，用一段实拍示范镜头怎么走。想让转动踩着节拍，再加一段音频。

## 提示词要点

先说清楚每一张参考图管什么，再写哪个物体移动、什么保持原样。

## 已知限制

动作完成后逐帧检查手指、瓶身轮廓和小字。需要跨镜接续时，为每一镜保留同一张清晰的参考图。
