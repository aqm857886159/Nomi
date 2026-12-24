# MCP 桥接与统一 `shot-manifest.json` 交接协议

[English](en/mcp-bridges.md)

Dramake 本身保持服务商中立，不强制绑定任何单个平台或 MCP 服务。当用户需要在同一个 Agent 会话里把 Dramake 的导演编排、分镜、时间线与下游生成、切片或后期工具打通时，可通过标准 MCP（Model Context Protocol）桥接与统一的 `shot-manifest.json` 完成数据交接。

## 典型生态协同闭环

| 下游工具 | 承担环节 | 交接介质 |
|---|---|---|
| **`clipforge-mcp`** ([xixihhhh/clipforge](https://github.com/xixihhhh/clipforge)) | 品牌/带货剧情的零成本素材合成、商品原图锁定、配音、字幕与快速预览出片 | `shot-manifest.json`、角色/商品参考图、分镜台词 |
| **`hotclip-mcp`** ([xixihhhh/hotclip](https://github.com/xixihhhh/hotclip)) | 成片或长集本地转写（SenseVoice / Paraformer / FireRedASR / Qwen3-ASR）、高光切片、9:16 竖屏重排与可编辑字幕导出 | 已验收成片 MP4、`edit-timeline.csv`、双语 SRT |
| **`ffmpeg-skill`**（本地 FFmpeg / ffprobe 技能或 CLI） | 代理转码、响度标准化（`-16 LUFS`）、无损封装、烧录/外挂字幕、自定义滤镜与横竖屏双母版交付 | `shot-manifest.json`、`edit-timeline.csv`、分轨音视频 |

## 开箱即用的 MCP 客户端配置

将下面的片段合并进 Claude Code（`.mcp.json`）、Codex CLI、Cursor 或 OpenClaw 的 MCP 配置中。只启用你实际安装并授权的服务；环境变量中的密钥不要提交到仓库。

```json
{
  "mcpServers": {
    "clipforge": {
      "command": "node",
      "args": ["/path/to/clipforge/mcp/clipforge-mcp.mjs"],
      "env": {
        "CLIPFORGE_BASE_URL": "http://localhost:3000",
        "CLIPFORGE_LLM_BASE_URL": "https://your-openai-compatible-endpoint/v1",
> *(Upstream external CLI/key example stripped for Nomi runtime safety.)*
        "CLIPFORGE_LLM_MODEL": "your-model-id"
      }
    },
    "hotclip": {
> *(Upstream external CLI/key example stripped for Nomi runtime safety.)*
      "args": ["tsx", "/path/to/hotclip/src/mcp/server.ts"],
      "env": {
        "HOTCLIP_LLM_BASE_URL": "http://127.0.0.1:11434/v1",
        "HOTCLIP_LLM_MODEL": "your-local-or-remote-model"
      }
    }
  }
}
```

### 与 `ffmpeg-skill` 协同

若客户端已安装本地 `ffmpeg-skill`（或允许直接调用本机 `ffmpeg` / `ffprobe`），Dramake 的交接顺序如下：

1. 使用 `python3 scripts/validate_plan.py --delivery` 校验所有本地素材、验收区间与 `output_sha256`（并由 `init_project.py --clean-deliverable` / `--clean-script` 保持交付文案与内部 QA 隔离）；
2. 使用 `python3 scripts/render_roughcut.py` 生成本地粗剪预览、HTML 分镜板、CMX 3600 EDL、剪映草稿（`draft_content.json`）与 `shot-manifest.json`；
3. 把 `shot-manifest.json` 传给 `ffmpeg-skill` 执行母版滤镜、响度均衡（`-16 LUFS`）、J/L cut 混音或双画幅封装；
4. 最后用 `python3 scripts/check_export.py --layout ... --require-audio --srt ... --scene-list ... --edit-timeline ...` 完成发布前技术门禁。

## 统一 `shot-manifest.json` 契约（`schema_version: "1.0"`）

`shot-manifest.json` 是 Dramake 向 MCP 服务、本地渲染器、NLE（剪映 / OpenCut / DaVinci / Premiere）传递机器可读生产状态的单一交换文件，不包含任何密钥、临时签名链接或私有凭据。

### 核心顶层字段

| 字段 | 类型 | 说明 |
|---|---|---|
| `schema_version` | string | 固定为 `"1.0"`，用于下游兼容性校验 |
| `project_id` | string | 项目稳定标识符 |
| `title` | string | 作品或单集标题 |
| `aspect_ratio` | string | 交付画幅，如 `"9:16"`、`"16:9"`、`"1:1"` |
| `fps` | number | 工作与交付帧率（如 `24`、`25`、`30`） |
| `resolution` | object | `{ "width": 1080, "height": 1920 }` |
| `characters` | array | 角色母版摘要（`character_id`、`voice_id`、`master_ref`） |
| `props` | array | 重复道具与后期文字层（`prop_id`、`state_id`、`text_plate_id`） |
| `blocks` | array | 8–30 秒生成段容器、所选模型路由、验收状态与尾帧路径 |
| `shots` | array | 段内节拍/镜头、时间区间、导演意图、运镜与物理合同 |
| `timeline` | array | 已验收源区间到成片时间线的精确映射（含轨道、速度、转场与 `output_sha256`） |
| `deliverables` | object | 导出文件路径（粗剪 MP4、HTML 分镜板、EDL、剪映草稿、中英文 SRT） |

### 示例 `shot-manifest.json`

```json
{
  "schema_version": "1.0",
  "project_id": "last-letter-ep01",
  "title": "The Last Letter",
  "aspect_ratio": "9:16",
  "fps": 24,
  "resolution": { "width": 1080, "height": 1920 },
  "characters": [
    {
      "character_id": "SENDER",
      "voice_id": "V1",
      "master_ref": "masters/sender_canonical.png"
    }
  ],
  "props": [
    {
      "prop_id": "PROP_LETTER_01",
      "state_id": "sealed_star_wax",
      "text_plate_id": "TXT_ENVELOPE_01"
    }
  ],
  "blocks": [
    {
      "block_id": "B01",
      "scene_id": "S1",
      "duration_s": 8.0,
      "selected_route": "wan3-or-seedance25",
      "candidate_status": "accepted",
      "accepted_media": "media/B01_v2.mp4",
      "tail_frame": "media/B01_v2_tail.png"
    }
  ],
  "shots": [
    {
      "shot_id": "SH01",
      "block_id": "B01",
      "start_s": 0.0,
      "end_s": 2.5,
      "directorial_intention": "establish missed departure and mysterious letter",
      "camera_path": "slow push-in",
      "dialogue_or_sound": "distant train departs over rain"
    }
  ],
  "timeline": [
    {
      "event_id": "E01",
      "track_type": "video",
      "track_id": "main",
      "block_id": "B01",
      "job_id": "J01",
      "accepted_range_id": "R01:opening",
      "source_media": "media/B01_v2.mp4",
      "source_in_s": 0.0,
      "source_out_s": 2.5,
      "timeline_in_s": 0.0,
      "timeline_out_s": 2.5,
      "speed": 1.0,
      "transition_out": "cut",
      "output_sha256": "<sha256-recorded-at-review>"
    }
  ],
  "deliverables": {
    "roughcut_mp4": "dist-review/roughcut.mp4",
    "storyboard_html": "dist-review/storyboard.html",
    "edl": "dist-review/edit.edl",
    "jianying_draft": "dist-review/jianying/draft_content.json",
    "subtitles": ["subtitles/en.srt", "subtitles/zh.srt"]
  }
}
```

## 安全与授权边界

- 在把任何本地视频或参考图提交给远端 MCP 工具前，遵守 [authorization-and-batch.md](authorization-and-batch.md) 的上传范围与费用上限约定；
- `shot-manifest.json` 只写项目相对路径，不得写入绝对私人目录、API Key 或临时签名 URL；
- 下游 MCP 工具返回成片后，仍须回到 Dramake 的 `check_export.py` 与冷观众门禁验收，不能以“工具调用成功”替代成片通过。
