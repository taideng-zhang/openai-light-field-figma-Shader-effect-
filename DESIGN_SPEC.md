# OpenAI-Style Light Field — Figma Background Tool 设计规格与路线图

> 创建日期：2026-12-29  
> 更新日期：2026-12-29（V2.1：三色槽回归并紧挨 Palette、Variation 改回 Seed 并加强同色板光影差异、Light Focus 与 Light Glow 相邻）  
> 状态：V2.1（静态 `Shader Fill`）已写回 Figma；后续计划（Animated 动效版 / Weave Workflow / Shader Effect / Batch Plugin）已记录在案。

---

## 1. 背景与目标

为社交媒体配图（1:1、4:5、9:16、16:9）与网站视觉（Hero Banner、OG Image）打造一个低门槛、高通透度、持续保持新鲜感的 Figma 背景生成工具，视觉参考来源于 `openai-design-file/` 中的 8 张渐变背景参考图。

### 为什么优先做 `Shader Fill`？
- **实时零成本、无限分辨率**：同一套 Fill 可直接套用到任意尺寸 Frame，拉大缩小不失真、不偏比例。
- **彻底解决 Mesh Gradient 发“脏”的问题**：
  1. 混色全部在 **OKLab / OKLCH 感知色彩空间** 中完成，避免 sRGB 混色产生的灰暗过渡段。
  2. 取消容易拖崩画面的多点 `color-point`，仅保留 **1 个轻量画布光心点（Light Focus）**，只平移光影重心，不破坏色彩比例。
  3. 采用 **连续亮度保持色域投影**（无硬阈值分支，避免纯蓝与饱和黄边界跳变）和真实 **分层折光/弧形光束/斜向射线** 程序化结构。

---

## 2. 参考图结构拆解（`openai-design-file/`）

| 参考图 | 对应色板预设 | 推荐光影构图 |
| :--- | :--- | :--- |
| `OpenAI_渐变背景参考_粉橙紫.png` | `Coral Lavender`（粉紫柔雾） | Soft Fog（柔雾渐变） |
| `OpenAI_渐变背景参考_蓝紫柔光.png` | `Periwinkle Glow`（蓝紫柔光） | Soft Fog（柔雾渐变） |
| `OpenAI_渐变背景参考_紫蓝色块.png` | `Violet Sky`（紫蓝折光） | Glass Fold（斜向折光色块） |
| `OpenAI_渐变背景参考_深浅绿色.png` | `Emerald Mint`（翡翠薄荷） | Glass Fold（斜向折光色块） |
| `OpenAI_渐变背景参考_蓝紫光束.png` | `Cobalt Beam`（蓝紫弧光） | Caustic Arc（弧形光束） |
| `OpenAI_渐变背景参考_暖橙色.png` | `Warm Apricot`（暖橙拱光） | Caustic Arc（弧形光束） |
| `OpenAI_渐变背景参考_青绿荧光.png` | `Lime Cyan`（青绿荧光） | Light Rays（斜向射线） |
| `OpenAI_渐变背景参考_青绿蓝.png` | `Aqua Horizon`（青绿蓝带） | Light Rays（斜向射线） |

预设名保持短名称，不把推荐构图写进选项。`Structure = Auto` 时，画面按当前 Palette 自动匹配推荐构图；面板上的 Structure 值保持 `Auto`，不会被改写。

---

## 3. V2.1 `Shader Fill` 完整规格（12 个扁平短标签控件）

Figma 原生 Shader 面板（`defineProperties`）为扁平静态列表，不支持条件隐藏、disabled、分组或长说明。V2.1 用短标签和相邻位置表达关系。

- **类型**：`fill`（`gen_fill`）
- **Figma 资源 id**：`42301a93-3e42-45c7-953e-e46fe19598ab`
- **色彩空间**：sRGB ↔ Linear RGB ↔ OKLab / OKLCH 全链路混色 + 无分支连续亮度保持色域投影
- **动效能力**：`isAnimated: false`（静态背景图；Motion 不回到本工具）
- **分辨率无关**：`renderScaleAware: true`，颗粒与光影比例在不同倍率导出下保持一致
- **强度滑块**：本轮保持 `0 – 1`，不改成百分比

| 顺序 | 控件名 | 类型 | 选项 / 范围 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `Palette` | `select` | 8 套预设 + `Random (OKLCH)` + `Custom` | `Coral Lavender` | 单一下拉选择预设 / 随机 / 自定义 |
| 2 | `Custom A` | `color` | RGB | `#FFA8B6` | 仅在 `Palette = Custom` 时读取；忽略 Alpha |
| 3 | `Custom B` | `color` | RGB | `#C084FC` | 仅在 `Palette = Custom` 时读取；忽略 Alpha |
| 4 | `Custom C` | `color` | RGB | `#A8D8FF` | 仅在 `Palette = Custom` 时读取；忽略 Alpha |
| 5 | `Seed` | `slider` | `0 – 100`（step 1） | `7` | 预设模式下锁定预设颜色，只变化光影；相邻 Seed 的光影差异要明显，但仍能认出当前色板。`Random (OKLCH)` 模式下同时生成新色板与形态 |
| 6 | `Tone` | `select` | `Airy Pastel` / `Vivid Glow` / `Soft Deep` | `Airy Pastel` | 控制整体明暗与饱和倾向 |
| 7 | `Structure` | `select` | `Auto` / `Soft Fog` / `Glass Fold` / `Caustic Arc` / `Light Rays` | `Auto` | Auto 时按 Palette / Seed 匹配构图 |
| 8 | `Angle` | `slider` | `-180° – 180°` | `-32°` | 手动选择构图时严格遵循滑块角度；仅 `Structure = Auto` 时叠加自然偏角 |
| 9 | `Light Focus` | `point` | `%`（`canvas_and_ui`） | `(38%, 35%)` | 光心位置。与下一行 `Light Glow` 相邻，但不合并成一个控件 |
| 10 | `Light Glow` | `slider` | `0 – 1` | `0.52` | 高光强度 |
| 11 | `Softness` | `slider` | `0 – 1` | `0.58` | 雾化程度 |
| 12 | `Grain` | `slider` | `0 – 1` | `0.28` | 胶片颗粒强度（`0` 仍保留约 `±1 LSB` 抖动以防 8-bit 渐变断层） |

兼容：若旧实例仍传入 V2 的 `variation` 或 `customGradient`，分别回退读取为 Seed 和三色采样，避免已有画面被重置。

---

## 4. 后续计划（已记录在案）

### 4.1 独立强动效版 `OpenAI Light Field (Animated)`
静态工具不恢复 Motion。未来如需用于网站 Hero 视频 / Reels 动态背景，单独拆出动效版 Shader，只提供更直观的单一 `Flow Speed` 滑块，并使用更明显的振幅与速度。可继续沿用 `Light Focus` + `Light Glow` 这对控件。

### 4.2 Weave Workflow（非渐变类参考图）
针对 `openai-design-file/` 中纯 Shader 难以复刻的有机质感与写实内容，后续单独搭建可复用的 Weave AI 工作流：
- `OpenAI_品牌封面参考_彩色笔触.webp`（手绘笔触肌理）
- `OpenAI_品牌横幅参考_柔和彩色流体.jpeg`（复杂流体艺术）
- `OpenAI_品牌横幅参考_绿色自然纹理.png`（自然植物/生态纹理）
- `OpenAI_频道横幅参考_ChatGPT场景.jpg`（场景摄影/插画）

### 4.3 Shader Effect（后处理层）
将本工具中的柔光高光、细腻胶片颗粒、OKLCH 轻调色能力拆分为独立的 `Shader Effect`（`gen_effect`），用于统一处理现成的照片、海报、文字层。

### 4.4 Generative Plugin（批量提效层）
后续轻量 Figma Plugin，界面支持中文 / 英文切换：
- 一键 Random；可锁定当前色板，只换光影
- 一次铺开 4–9 张不同 Seed / Tone 备选方案
- 一键铺开多尺寸画板（1:1、4:5、9:16、16:9；以及 IG 1080×1080 / Story 1080×1920 / X Header 1500×500 / OG 1200×630）
- 用缩略图选择预设，而不是只靠长下拉
- 恢复默认、复制当前参数到其他画板
- 品牌色板库快速切换与导出

Plugin 若要在 Random 结果上锁定色板、只换光影，内部需要把色板种子和光影种子拆开。静态面板仍只保留一个 `Seed`。
