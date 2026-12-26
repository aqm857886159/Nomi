# 官网技能封面手绘清单

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

## 设计卡

- ★1 访客在中英文技能库按缩略图找到分镜、表情等配方，再打开详情读配方与署名。用官网导出清单、双尺寸图片接触表和双语静态页核对。
- ★2 技能包的 `SKILL.md` 指向唯一运行时预览。App、官网卡片、相关推荐和分享图共用这个来源，官网沿用已有 WebP 地址。现有项目和技能入口无需迁移。
- ★3 以手绘 SVG 为母版，本地栅格化到技能包，再由官网导出器派生 WebP。上游配方的作者、修订和许可证仍归配方来源字段。
- ★4 沿用当前封面布局和 director 的暖纸、墨线、蓝色块规范。缺少插画或来源错误时，在生成阶段报告技能名。
- ★9 核对所有 curated 技能的新旧来源、图意、两档尺寸和重复生成哈希。反例包括上游样图冒作封面、只替换小图、删图后列表失去预览。回滚时一起恢复母版、技能指针和静态产物。

## 逐张盘点

| 技能名 | 原 provenance | 新 provenance | 线稿画面 |
|---|---|---|---|
| curated-film-storyboard | upstream-output | illustration | 三格宽银幕里，同一艘帆船从远景驶入近景，最后一格的帆着蓝。 |
| curated-expression-sheet | upstream-output | illustration | 三张相同方卡分别画下弯、上拱和张开的口形，中间一格着蓝。 |
| curated-outpaint | upstream-output | illustration | 山脊跨过两条虚线画幅边界，在扩出的天空里露出蓝色圆日。 |
| curated-product-exploded-view | upstream-output | illustration | 盒盖、两枚耳机和充电盒沿组装方向分层，其中一枚耳机着蓝。 |
| curated-multi-view | upstream-output | illustration | 带方形开口的盒体分别展现正面、斜侧面和顶面。 |
| curated-cross-view | upstream-output | illustration | 弧形箭头连接同一对方块的正视与俯视图，俯视图用蓝色标出机位。 |
| curated-product-turntable | upstream-output | illustration | 一只运动鞋置于椭圆转台，弧线和蓝色箭头标出旋转方向。 |
| curated-eyewear-light | upstream-output | illustration | 一副宽框眼镜，右侧镜片上掠过一道蓝色反光。 |
| curated-candle-mood | upstream-output | illustration | 玻璃烛杯托起蓝色火苗，一缕细烟向上弯曲。 |
| curated-coffee-pour | upstream-output | illustration | 倾斜的小壶向杯中注入蓝色细流，杯底落在碟沿上。 |
| curated-product-unboxing | upstream-output | illustration | 掀起的盒盖与敞开的纸盒之间，露出一只蓝色小瓶。 |
| curated-expression-reference | upstream-output | illustration | 圆角参考卡上的蓝色弧形口形，由箭头传到另一张折角卡上。 |
| curated-restore-image | upstream-output | illustration | 左侧山景被折痕切断，右侧修复后山脊重新接合。 |
| curated-product-condensation | upstream-output | illustration | 瓶身凝结三粒不同大小的水珠，最大一滴着蓝。 |
| curated-product-before-after | upstream-output | illustration | 同一鞋型并列，蓝色擦镜斜带分开带污痕与擦净的两边。 |

## 公开范围与验收

官网已提交的发布基线为 `0.23.2`。这一版有 48 张技能封面。除表中的 15 张外，历史收据 `docs/design/covers/generation-receipt.json` 记录了另外 33 张技能插画的付费生成任务。这 33 张也按已批准的几何隐喻手绘了 SVG。提示词库的效果与表情条目独立于技能库。尚未进入该官网基线的 `director-3dbox` 在 App 内使用预演截图。

运行 `node scripts/covers/generate-covers.mjs` 从技能包内的 SVG 生成 PNG。官网沿用技能的预览指针，按质量 80 派生两档 WebP。在 `site-media.json` 记录母版、PNG 和两档 WebP 的摘要，`check:site` 可据此发现覆盖旧文件或漏导出。配方原作者和许可证仍交由官网署名检查核对。

- 48 张图逐张看过接触表。原地址上的 96 个 WebP 均可解码，分别为 640×360 或 1280×720。强制重新编码后，96 个文件的 SHA-256 全部一致。
- 15 张 curated 的小图为 2,412–5,142 字节，大图为 4,744–10,890 字节。原有公开 director 封面对应上限为 6,412 和 16,776 字节。`cover-budget.mjs` 管理生成费用，仓库没有在该文件规定 WebP 字节上限。
- 数据导出的反例回放分别恢复了分镜条目的上游来源标记和单独一张旧 1280 版样图。两次核对均报错，恢复自绘资产后通过。
- 中文和英文列表卡片、详情页分享图均检查过引用。沙箱内 Chromium 在 macOS Mach 端口注册时被拒绝，浏览器页面截图待宿主复核。
