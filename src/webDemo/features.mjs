// Site and demo consume the same rows. A row describes the approved scope, not a walk result.
const groups = [
  ['direct', '直接能点', 'Hands-on', [
    ['script', '剧本文稿：改字、标题、列表、撤销', 'Script editor with headings, lists, text edits and undo'],
    ['storyboard', '分镜表：改提示词、换模型、改时长和画幅', 'Edit prompts, models, duration and aspect ratio in the storyboard'],
    ['canvas', '画布：拖动、缩放、连线、整理、编组', 'Move, zoom, connect, arrange and group nodes'],
    ['views', '画布和列表视图来回切', 'Switch between canvas and list views'],
    ['timeline', '时间轴：拖播放头、看叠化、改画幅', 'Scrub the timeline, preview a dissolve and change aspect ratio'],
    ['edit', '图片轻编辑：裁剪、旋转翻转、切宫格、画板', 'Crop, rotate, flip, split images into grids and draw on a whiteboard'],
    ['preview', '加入时间轴、全屏看图', 'Add to the timeline and view images full screen'],
    ['rail', '左栏：文稿、目录、Skill、提示词', 'Open documents, the outline, skills and prompts in the sidebar'],
    ['agent-panel', 'Agent 面板三种摆法：收起、浮窗、靠边', 'Collapse, float or dock the Agent panel'],
  ]],
  ['sample', '靠示例数据', 'Sample project', [
    ['anchors', '跨镜头一致：小机器人、小男孩、黄昏老街三张定妆图', 'Keep the little robot, the boy and the old street at dusk consistent with three reference images'],
    ['versions', '一镜多版：镜 01 的 3 个版本铺开挑主图', 'Compare three versions of shot 01 and pick the main image'],
    ['price', '生成前约价：按 APIMart 公开价算，没公开价的不显示', 'Preview estimates from public APIMart rates. Unlisted prices stay blank'],
    ['assets', '素材文件夹和 @ 引用', 'Browse asset folders and insert @ references'],
    ['workflow', '流程模板一键套用', 'Apply a workflow template in one click'],
    ['nodes', '声音节点、剪辑节点', 'Explore audio and clip nodes'],
    ['frames', '视频截首帧、尾帧', 'Extract the first and last frames of a video'],
    ['director', '3D 导演台：点「进入」才加载', 'Load the 3D director only when you choose Enter'],
  ]],
  ['replay', '录好的回放', 'Recorded playback', [
    ['question', 'Agent 拿不准时先问你', 'See the Agent ask when it needs clarification'],
    ['approval', '要花钱的一步停下来等你确认', 'Review a request for confirmation before spending'],
    ['split', '剧本一键「拆成镜头」', 'Break a script into shots in one click'],
  ]],
  ['desktop', '只在桌面版', 'Desktop only', [
    ['generate', '真的生成图片、视频、配乐', 'Generate images, videos and music'],
    ['export', '导出 MP4', 'Export an MP4'],
    ['connect', '接 APIMart Key、中转站、ComfyUI、MCP', 'Connect an APIMart key, relay, ComfyUI or MCP'],
    ['image-tools', '抠图、高清、扩图、图层分离', 'Remove backgrounds, upscale, extend images and separate layers'],
    ['video-tools', '视频按镜头拆解、提取深度、裁切', 'Split video into shots, extract depth and trim clips'],
    ['chat', '和 Agent 自由对话', 'Chat freely with the Agent'],
  ]],
]

export function demoFeatures(locale) {
  const column = locale === 'en' ? 2 : 1
  return groups.map(group => ({
    id: group[0],
    title: group[column],
    items: group[3].map(row => ({ id: row[0], label: row[column] })),
  }))
}
