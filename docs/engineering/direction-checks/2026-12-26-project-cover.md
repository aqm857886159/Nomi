# 项目列表的封面从哪里来

全图见 [草稿到保存](2026-12-23-draft-save-seam.md) ①、⑤及[列表读面](2026-10-22-project-library-list.md)。这里只换摘要的媒体派生，登记、锁、保存和列表成员不变。

## 0. 一句话根因

两处摘要都先装满图片桶，丢掉了创作者在剪辑时选的版本和顺序。卡片又独立裁切前景。

## 1. 归类

| 现象 | 直接原因 | 类 |
|---|---|---|
| cf6f9d695d 前纯视频无封面 | 视频地址进图片 | 媒体类型丢失 |
| 定妆图压过成片 | 两个进程都只看节点数组 | 顺序和版本丢失 |
| 竖片被裁 | 前景用 cover | 比例丢失 |

## 2. 为什么会复发

同一张卡从桌面列表、浏览器列表和保存后内存刷新进入。两份算法即使对拍相等，也可能同时选错。对应⑫，点开项目应能看见封面所指的那一镜。历史存盘修复集中在写入与恢复，和只读选图分开处理。

## 3. 预测

换主图后重回首页，旧逻辑会丢掉剪入版。镜号和节点数组顺序不同，首镜会漂移。用 projectCoverDerive.test.ts 的固定输入复查两例。

## 4. 靶子

独立走查给出目的和画面。新增测试由实现者编写，对拍之外直接断言媒体地址。画面完整和点击后的真实观察待独立核验。

## 5. 归属

这一整块：项目卡片识别成片与镜头。

归谁：electron/shared/canvas/projectCoverDerive.ts:1 跨端解释媒体来源，卡片用 CSS [object-fit](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/object-fit) 保留比例。

我们哪里绕开了它：原 electron/workspace/workspaceRepository.ts:161 和 src/workbench/project/projectCoverDerive.ts:30 各排一次，ProjectLibraryPage.tsx:124、140 均裁切。

VEED [竖片预览](https://mobbin.com/screens/4e69cbfa-7ae3-4cde-a2aa-b9e30cfd4024) 明确保留完整前景。[Premiere](https://helpx.adobe.com/premiere/desktop/edit-projects/change-clip-sequence/rename-tracks.html) 区分项目展示与原文件。用现有 [Tailwind 3.4.19](https://github.com/tailwindlabs/tailwindcss/blob/v3.4.19/src/corePlugins.js#L2024) 的 object-contain。选哪版依赖本产品的时间轴引用与镜号，只在项目投影处理。

## 6. 取舍

| 方向 | 做法 | 代价及复发风险 |
|---|---|---|
| 继续补 | 两端各加排序 | 规则仍可能漂移 |
| 换成共享派生（推荐） | 一次选定媒体，前景保全 | 需读取轨道，旧数据继续走媒体分流 |
| 删去剪辑引用 | 只显示节点 | 无法找回被剪入的旧版 |

## 7. 取舍核心

竖片前景变窄，换来从头到脚的完整构图。

## 特征测试

src/workbench/project/projectCoverDerive.test.ts、electron/workspace/thumbnailDerive.equivalence.test.ts 已覆盖导入视频、脏记录、上限。前者新增剪入旧版及无时间轴样本。尚未执行。
