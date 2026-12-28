# director/panels/
> L2 | 父级: ../CLAUDE.md
> 导演台 V2 的 DOM 面板层（2026-09-09 五簇重排：视口左缘创建栏 / 底中底栏 / 右下显示模式三条已删，控件全部收进 topbar/）：只组合 src/design 原语与 token 类名，业务全部通过 useDirectorStore 读写 model 层；three 世界经 ViewportApiContext 命令式调用。
> 成员清单
> topbar/: 精修顶栏（唯一常驻控件条）与两面共用的顶栏件，见 topbar/CLAUDE.md
> context/: 精修「选中才出」的属性卡（ContextCard，显隐由 store.selection derive）与按需面板的 Esc 归属件，见 context/CLAUDE.md
> CreationModeContext.ts: 角色放置 / 画框和当前视角取景的注入接缝；hook 只在 DirectorEditor 调一次（视口要指针路由与 ghost ref、空场与顶栏「＋添加」要发起），避免两份互不知情的模式状态
> EditorSplit.tsx: 两栏可拖分栏（横/纵），比例持久到 localStorage（nomi:director:split:*），指针捕获 + 方向键/Home/End
> Popover.tsx: 上 / 下 / 右锚定浮层与 PopoverItem。FloatingPortal + fixed 脱离分栏裁切，层级走 NOMI_OVERLAY_Z_INDEX.popover。FloatingTree + useDismiss 逐层处理外点和 Esc，data-nomi-escape-layer 让编辑器让路，页格隐藏时停用。
> usePanoramaImport.tsx: 720 全景导入流程：类型 / 80MB 校验 → 读尺寸（非 2:1 软警告）→ object URL 先预览 → 资产桥落盘换托管 url → 无桌面运行时退回 data URL 并提示临时（反馈就地，hook 自带 status 条）
> panoramaImport.ts: 720 全景导入校验常量（80MB 上限、2:1 ±3% 标准比例判定；切换门从 V1 入籍）
> imageFile.ts: 读图片尺寸 / 文件转 data URL（全景导入与资产库上传共用）
> LinkedAssetsContext.ts: 画布连线带进来的全景 / 泼溅 / 模型引用注入（DirectorEditor 提供，资产库只读消费，不入工程）
> shotStrip/: 导演视图（3D-BOX）底部镜头条：DirectorShotStrip（未有镜头时补人或机位，有镜头时播放行 + 按时长等比的镜头卡 + 播放指针，点卡选镜）、shotLabels（镜头卡 / 预览小窗 / 顶栏三处共用的一份措辞）、useShotFocusTag（Agent 输入框「正在改：镜头 N」标签）
> dialogs/: 模态对话框（动作库弹窗 / 手机虚拟相机二维码），见 dialogs/CLAUDE.md
> outputs/: 产物弹层（截图 / 视频列表、发送到画布 / 删除），见 outputs/CLAUDE.md
> viewport/: 视口容器与叠加层，见 viewport/CLAUDE.md
> side/: 大纲（住顶栏「▤ 图层名 ▾」浮层）与资产库（左侧抽屉），见 side/CLAUDE.md
> inspector/: 属性检查器（住 context/ContextCard），见 inspector/CLAUDE.md
> fields/: 检查器字段原语，见 fields/CLAUDE.md
> 法则: 成员完整·一行一文件·父级链接·技术词前置
> [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
