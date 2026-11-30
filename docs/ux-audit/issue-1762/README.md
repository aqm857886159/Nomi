# Nomi UX/UI 体验走查截图资料（Issue #1762）

对应总纲 Issue：[aqm857886159/Nomi#1762](https://github.com/aqm857886159/Nomi/issues/1762)

## 一、用户实际体验原图（7 张）

1. **顶栏右侧图标尺寸与任务弹窗大留白**
   ![01-user-topbar-task-panel](./01-user-topbar-task-panel.png)
2. **Nomi Agent 浮窗（小人过小、顶栏/底栏按钮杂乱不匹配、缺推理开关）**
   ![02-user-agent-panel](./02-user-agent-panel.png)
3. **图片节点上方悬浮工具栏按钮过多与下拉不一致**
   ![03-user-image-toolbar](./03-user-image-toolbar.png)
4. **视频节点空态过小、输入框与首帧 / Seedance 2.5 全能参考及 `@` 引用问题**
   ![04-user-video-node](./04-user-video-node.png)
5. **更多（`...`）菜单分割线与冗余项（复制为变体 / 定稿 / 生成记录）**
   ![05-user-more-menu](./05-user-more-menu.png)
6. **左下角 `...` 菜单隐藏高频画布视图操作（重置视图 / 编组 / 整理画布 / 地图）**
   ![06-user-canvas-bottom-menu](./06-user-canvas-bottom-menu.png)
7. **同一失败图片节点顶部真实拒绝原因与下方“未知错误”兜底文案前后矛盾**
   ![07-user-error-card-mismatch](./07-user-error-card-mismatch.png)

## 二、全量自动化走查关键实测图（8 张）

8. **新项目创作首屏大留白、顶栏右侧小图标与 Agent 栏密度**
   ![08-audit-project-first-open](./08-audit-project-first-open.png)
9. **任务弹窗空态留白且与下方 Agent 输入框叠层**
   ![09-audit-task-panel-empty](./09-audit-task-panel-empty.png)
10. **选中图片节点（头上悬空复制钮，生成框含建议芯片高度 216px）**
    ![10-audit-image-selected](./10-audit-image-selected.png)
11. **打字后建议芯片行消失，生成框高度骤减 30px 至 186px**
    ![11-audit-image-typing-shrink](./11-audit-image-typing-shrink.png)
12. **视频空节点比例失调且头上悬空复制钮**
    ![12-audit-video-selected](./12-audit-video-selected.png)
13. **左下角 `...` 菜单隐藏高频画布视图操作（实测展开态）**
    ![13-audit-zoom-bar-menu](./13-audit-zoom-bar-menu.png)
14. **设置 S-A v2（800×600）通用页过挤（滚动高度 1153px）**
    ![14-audit-settings-general](./14-audit-settings-general.png)
15. **Agent 浮窗遮挡右侧画布节点**
    ![15-audit-agent-overlap](./15-audit-agent-overlap.png)
