# AI小组

「AI小组」既是本系统的产品名（2026-12-08 起取代「宏昊化工」「宏昊 AI 工作台」），也是这套设计系统的名字。企业智能运营工作台的设计系统，服务采购、研发、销售与项目执行等跨部门团队。界面以「企业 / 现代」的严谨为底，用清晰的层级让关键指标、待审批事项和 AI 辅助流程一眼可见。

- **品牌性格**：可靠、果断、结构化、清晰。
- **主题**：浅色优先，另有一套以琥珀为主色的深色主题（Dark · 琥珀）。冷调岩灰表面分隔导航、画布与卡片，靠色阶而不是粗边框。
- **来源**：`ai_design_system.md` 与 18 个 Stitch 页面（任务面板、会议记录、采购看板、测算工具、资料空间、系统设置、登录、插件与 MCP 等）的 `tailwind.config` 与实际 class 用法。
- **在本项目里怎么写**：本项目是 React + 普通 CSS / CSS Modules + lucide-react，没有 Tailwind。本文与参考页面里出现的 Tailwind 类名只用来读懂参考页面，落地写法一律按 [IMPLEMENTATION.md](IMPLEMENTATION.md)。

## 内容原则

- **语气**：直接、可执行、无歧义。按钮用主动动词：`去处理`、`整理分工`、`导入会议`、`查看简报`、`创建任务`、`更新价格 →`，不用「确定」「提交」这类泛称。
- **日期**：`YYYY-MM-DD HH:mm`（如 `2026-12-09 14:00`）；日历块用 `MM月DD日`。
- **数字**：计数、百分比、金额一律 `tabular-nums`，表格、行内和元数据中的数字、日期及 ID 用 `mono-sm`。指标卡数值、价格卡金额、测算结果及编辑中的价格从 `headline-md` 起，主结果用 `headline-lg` 或 `display-md`，均加 `tabular-nums`。计数胶囊写量词：`4 个任务`、`2 项`。
- **状态词**：短、名词化：`待执行`、`待承接`、`受阻`、`已启用`。
- **Toast**：过去时陈述结果：`已切换至列表视图`、`已打开系统设置`。

## 视觉基础

### 颜色：中性为主，颜色只承载意义

90% 以上的界面是白、冷岩灰与深炭墨：画布 `background`，卡片 `surface-container-lowest`，发丝线 `outline-variant`，文字 `on-surface` / `on-surface-variant`。

- **琥珀黄 `primary`** 用于主按钮、当前导航、进度条、执行耗时圆点与图表主序列。主按钮上的文字是 `on-primary`（深炭墨），hover 换 `primary-container`。
- **白底上的品牌色文字**用 `on-primary-tint`，绝不用 `primary`（琥珀黄在白底上对比度只有约 1.5:1）。
- **当前导航项**：`primary-tint` 底 + `on-primary-tint` 字 + `shadow-nav-active`，图标改为填充态。
- **状态色**是「低声」的淡底胶囊：`success-container`/`on-success-container`、`warning-container`/`on-warning-container`、`error-container`/`on-error-container`，前置 6px 实心状态点（`success`/`warning`/`error`/`outline`）。只用于状态胶囊与风险提示，**不做装饰性图标底**。

- **趋势图**：主序列（如行情优先）用 `primary` 并加浅面积填充，对比序列（如库存优先）用 `on-surface`。
- **涨跌**：涨价用 `error`，胶囊用 `error-container` 底与 `on-error-container` 字；跌价对应 `success`、`success-container` 与 `on-success-container`。

### 深色主题（Dark · 琥珀）

深色主题与浅色共用同一套 token 名，只换值；**品牌色不变**，依旧是琥珀黄 `primary` + 深炭墨字 `on-primary`。

- **底色来自品牌标志**：画布 `background` = 标志方圆的 `brand-ink-bottom`（#0B0F17），让黑金品牌在深色下自然延伸。
- **层级靠明度**：深色里卡片 `surface-container-lowest`（#171C26）比画布亮，侧边栏/看板列 `surface-container-low`（#0F141C）介于两者之间；越「高」的层越亮。
- **hover 方向反转**：浅色主按钮 hover 加深到 #EAB308，深色提亮到 #FDE047（同一个 `primary-container`）。
- **当前导航**：`primary-tint` 变成琥珀调的暗底（#2A2410），字 `on-primary-tint` 用亮金 #FDE047。
- **状态色**：提亮实色、压暗容器。警告改用橙色 #FB923C，和琥珀主色拉开距离，避免把「警告」误读成「品牌」。
- **阴影**：去掉浅色里的白色顶部高光（改为 4–6% 白），环境阴影加深为纯黑；层级主要靠表面明度而不是阴影。
- **不变的**：品牌标志、`brand-*`、`ai-orb-*` 两个主题同值。
- 对比度已校验：所有文字/背景组合 ≥ 4.5:1（次要文字 `on-surface-variant` 在卡片上 7.1:1，状态点 ≥ 6:1，`outline` 4.5:1）。

### 字体

| 角色 | 字体 | 用于 |
| --- | --- | --- |
| Display | Schibsted Grotesk 600/700 | 页面标题、KPI、区块标题、字标 |
| Body | Commissioner 400/500/600 | 正文、元数据、表单、按钮 |
| Mono | Source Code Pro 500 | 会议 ID、时间戳、表格数字 |

最小字号是 `caption`（12px），只用于图注、尺寸标注这类次级说明，颜色不浅于 `outline`。

字号以 main 分支默认档的实测值为基准收敛成整数档，只用下面几档，不再单独写 12.5、13.5、14.5 这类中间值：

| 档位 | 变量 | 用于 |
| --- | --- | --- |
| 12px | `caption` | 徽标、计数、时间、卡片附注 |
| 13px | `label-sm` / `mono-sm` | 次要说明、表头、行内元数据、紧凑切换（`sliding-segments`） |
| 14px | `body-sm` / `label-lg` | 密集正文、列表标题、卡片小标题 |
| 15px | `body-md` / `label-md` | 正文、侧栏导航与会话行、按钮、分段页签、设置菜单 |
| 16px | `title-md` | 卡片与区块标题 |
| 18px 及以上 | `headline-*` / `display-*` | 页面与弹窗标题（弹窗标题用 20px `headline-sm`）、KPI |

可点击控件统一用 `label-md`（15px）；导航选中态只加粗，不换字号。

三者在本项目通过 `@fontsource/*` 打包到本地（内网与国内网络不依赖 Google Fonts），中文回落到原有系统字体栈（Segoe UI Variable / Microsoft YaHei UI / PingFang SC）。字号随「设置 → 字号」档位联动，默认档等于规范值。实际使用频率：`label-sm` > `body-sm` > `mono-sm` > `title-md` > `label-lg` > `body-md`，这是一个「小字号、高密度」的工作台。

### 布局与间距

- 桌面端：左侧固定导航 + 流式主区（最大 `content-max`）。12 栏网格，槽宽 `space-5`。参考页面导航宽 `sidebar-width`（240px）；本项目侧栏要放项目与会话列表，保留现有 292px 左栏和 320px 右侧上下文栏（见 IMPLEMENTATION.md「布局」）。
- 节奏：4px 步进，`space-N` = N × 4px。参考页面里写作 `gap-N` / `p-N`；本项目写 `var(--space-N)`，半格的点换成下划线（`--space-2_5`）：

| token | 值 | 参考页面写法 | 典型用法 |
| --- | --- | --- | --- |
| `space-0.5` | 2px | `p-0.5` / `py-0.5` | 分段控件槽、胶囊上下内边距 |
| `space-1` | 4px | `gap-1` | 图标与文字微间距 |
| `space-1.5` | 6px | `gap-1.5` | 按钮内图标与文字、状态点与文字 |
| `space-2` | 8px | `gap-2` | 行内元素、按钮组 |
| `space-2.5` | 10px | `gap-2.5` / `py-2.5` | 导航项图标与文字、列表行上下内边距 |
| `space-3` | 12px | `p-3` / `px-3` | 导航项、列表行内边距，看板列内边距 |
| `space-3.5` | 14px | `p-3.5` / `gap-3.5` | 看板任务卡内边距、看板列间距 |
| `space-4` | 16px | `p-4` | 卡片、提醒条、侧边栏内边距 |
| `space-5` | 20px | `gap-5` | 网格槽宽 |
| `space-6` | 24px | `px-6` | 顶栏、内容区水平内边距 |
| `space-7` | 28px | `p-7` | 页面外边距 |
| `space-8` | 32px | `gap-8` | 区块之间 |
- 控件高度只有三档：

| token | 值 | 用于 |
| --- | --- | --- |
| `control-sm` | 28px | 分段控件内的图标按钮、紧凑工具栏 |
| `control-md` | 32px | **默认**：工作台里所有按钮、输入框、图标按钮、筛选器、「问 AI」 |
| `control-lg` | 40px | 只用于登录等独立表单 |

工作台内不出现 36px 或 40px 的按钮：提醒条里的主按钮也是 32px，和页面其他主按钮同高。

### 层级与质感

层级靠**色阶对比**（`background` 上放 `surface-container-lowest` 卡片），再叠一层克制的「光学玻璃」质感：

- **卡片**：`radius-md`（12px），95% 不透明白底 + `backdrop-blur-md`，80% 的 `outline-variant` 发丝边，`shadow-card`（环境阴影 + 顶部 1px 高光）。hover 时边框加深到 `outline`，不放大、不抬升。
- **毛玻璃外壳**：侧边栏 `surface-container-low` 80% + `backdrop-blur-2xl` + `shadow-sidebar-edge`；顶栏 `surface-container-lowest` 80% + `backdrop-blur-xl` + `shadow-chrome`。
- **弹层**：`shadow-overlay`。

### 形状

圆角按「在页面里」还是「浮在页面上」分层：

| token | 值 | 用于 |
| --- | --- | --- |
| `radius-sm` | 6px | 分段控件内的选项 |
| `radius-default` | 8px | 按钮、输入框、导航项、列表行（主力） |
| `radius-md` | 12px | **卡片**、看板列、下拉菜单——所有页面内容器 |
| `radius-lg` | 16px | 浮层：模态框、检查器抽屉、AI 输入框 |
| `radius-xl` | 24px | 登录认证卡 |
| `radius-full` | 9999px | 胶囊、头像、状态点、「问 AI」 |

卡片和外面的看板列同为 12px，靠表面色阶区分而不是靠圆角大小。所有控件（包括当前导航项、菜单项）都是 8px：同一行里的控件圆角必须一致。

### 动效

只动 `transform`、`opacity` 和颜色。本项目已有一套经确认的动效变量（`src/styles.css` 根变量，规则见 `docs/components.md`「动效」），**沿用它们，不新增时长**：

| 规范名 | 参考页面 | 本项目变量 | 用于 |
| --- | --- | --- | --- |
| state-change | 120ms ease-out | `--motion-press`（120ms）/ `--motion-fast`（160ms）+ `--ease-out` | 按下、hover、tab 切换、颜色变化 |
| surface-enter | 220ms | `--motion-enter`（190ms）、抽屉 `--motion-drawer` + `--ease-drawer`，退出 `--motion-exit` | 面板、弹层、抽屉进入与退出 |

按下反馈：主按钮 `transform: scale(.98)`。减少动态效果时关闭非必要过渡。

## 图标

- 参考页面用 Material Symbols Outlined（`wght 300`）。**本项目用 lucide-react，不引入 Material Symbols**；找同义的 lucide 图标替换。
- 线宽：默认 `strokeWidth={1.75}`（接近参考页面的细线）；当前导航项 `strokeWidth={2}`（代替参考页面的 `FILL 1`）。
- 尺寸只有四档，每档差 2px（lucide 写 `size={16}`）：

| token | 值 | 用于 | 现有代码改法 |
| --- | --- | --- | --- |
| `icon-xs` | 14px | 胶囊、标签、行内元数据 | 12/13 → 14 |
| `icon-sm` | 16px | 按钮内、菜单项、搜索框、下拉箭头 | 15 → 16 |
| `icon-md` | 18px | 导航、工具栏、列表行、视图切换（最常用） | 17/19 → 18 |
| `icon-lg` | 20px | 「问 AI」球、强调 | 22/24 → 20 |

- 例外：空状态插画图标（`EmptyState` 的 48px 灰线图标、任务五列空态 SVG）属于插画，不算图标档位，保持现状。
- 颜色跟随文字（`currentColor`）：默认 `on-surface-variant`，hover/选中 `on-surface`。

## 品牌标志

产品名统一为「AI小组」，标志统一为下面的黑金晶体标志（取代现有 `public/brand-gold-20261022.svg`）。命名与替换范围见 IMPLEMENTATION.md「产品名与标志」。

文件见 `assets/ai-xiaozu-mark.svg`，用法见 `assets/README.md`。**阳极氧化黑色方圆**（`brand-ink-top` → `brand-ink-bottom`，1px 10% 白色高光边，Apple 连续曲率）中央放**两层棱面金色晶体**（上棱面 `brand-gold-light` → `brand-gold`，下棱面 `brand-gold` → `brand-gold-deep`，88% 不透明），位于 58% 的光学安全区内。

- 侧边栏：32×32 标志 + `title-md` 字标「AI小组」。
- 登录页：56×56 标志 + 「登录 AI小组」，毛玻璃认证卡 `radius-xl`。
- 聊天助手回合：16×16 标志。
- **克制原则**：黑金组合只用于标志与入口焦点，不要铺到卡片、页头或背景上。

### 「问 AI」虹彩球

AI 入口是唯一允许出现彩色渐变的地方：白色胶囊（`radius-full`、`control-md` 高）内放 20px 虹彩球（`ai-orb-cyan` → `ai-orb-indigo` → `ai-orb-pink`，左上高光），外加 `shadow-ai-orb` 冷靛蓝光晕，深色文字「问 AI」。工作台/弹窗内的 AI 推理态只用一个琥珀小圆点 + 耗时文字。

## 组件

组件规范见 [COMPONENTS.md](COMPONENTS.md)：Button、Badge、Card、NavItem、ListItem、SegmentedControl、SearchInput。真实写法以参考页面为准（见 [REFERENCE_PAGES.md](REFERENCE_PAGES.md)）。

## 已定决策（不要回退）

| # | 决策 | 写法 |
| --- | --- | --- |
| 1 | 深色主题以琥珀为主色，弃用旧的蓝色 dark 色板 | `<html class="dark">`；本项目暂不开放切换，见 IMPLEMENTATION.md |
| 2 | `inverse-primary` 浅色 `#FACC15`、深色 `#854D0E`，全系统无蓝色 | — |
| 3 | 间距 4px 步进，含半格 0.5/1.5/2.5/3.5 `var(--space-2_5)`、`var(--space-3_5)` |
| 4 | 卡片圆角 12px；16px 只给浮层（模态框、抽屉、AI 输入框） | 卡片 `var(--radius-md)`，浮层 `var(--radius-lg)` |
| 5 | 所有控件圆角 8px | `var(--radius-default)` |
| 6 | 图标四档 14/16/18/20px | lucide `size` 只取 14、16、18、20 |
| 7 | 控件高度三档 28/32/40px；40px 只用于登录等独立表单 | `--control-sm`、`--control-md`、`--control-lg`；不要 34、36、38、42px |
| 8 | 删除 `tertiary` 色 | 不存在 `--c-*tertiary*` |
| 9 | 最小字号 `caption` 12px | `font: var(--type-caption)` |
| 10 | 产品名改为「AI小组」，标志改为黑金晶体标志 | 见 IMPLEMENTATION.md 第 9 节 |
| 11 | 焦点环用 `on-primary-tint`，不用琥珀 `primary`（琥珀在白底上约 1.5:1，看不清） | `outline: 2px solid rgb(var(--c-on-primary-tint))` |
| 12 | 菜单与下拉面板圆角统一 12px（含原 14px 的上传加号菜单） | `var(--radius-md)` |
| 13 | 手机触控区保留 44px，看得见的控件仍按 28/32/40px | 用透明扩展点击区，不放大控件本身 |
| 14 | 开关开启态用深色 `on-surface`（照参考页 `5.html`），轨道只用一档尺寸 | 见 COMPONENTS.md「Switch」 |
| 15 | 项目颜色（蓝、绿、琥珀、紫、玫红、岩灰六种）是用户保存的数据色，不受「无蓝色」限制 | 列为例外，见 IMPLEMENTATION.md 第 7 节 |
| 16 | 任务状态按含义归入四类状态色 | 见 COMPONENTS.md「Badge」 |
| 17 | 分段控件、单选、按钮保留各自现有的无障碍语义，只换外观 | 见 COMPONENTS.md「SegmentedControl」 |
