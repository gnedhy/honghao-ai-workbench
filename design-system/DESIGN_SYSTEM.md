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

2026-12-15 定稿（来源：Tone UI 纯白主题 + 本项目琥珀品牌，过程见 `plans/2026-12-15-组件规范补齐草稿.md` 7.1 节）。约 90% 的界面是白与 Zinc 中性灰，颜色只出现在需要表达意思的地方。六类颜色各管一件事：

| 类别 | token | 只用来 | 面积 |
| --- | --- | --- | --- |
| 中性 | 表面四层、四级文字、三级边框（见下） | 画布、卡片、文字、边框；导航选中；控件的开、勾选、已填 | 约 90% |
| 品牌强调 | `primary` / `primary-container` / `primary-tint` / `on-primary-tint` | 每屏一个主动作；需要人限期处理的提醒卡；进度条；白底图表主序列 | 约 1% |
| 状态 | `success` / `warning` / `error` / `info`，各五个角色 | 告诉人结果：成功、注意、失败、说明 | 点、图标、胶囊、一条提示条 |
| AI | `ai` 五个角色 | 只标记「AI 生成 / AI 在工作」 | 很少 |
| 任务状态 | `stage-idle / active / attention / review / done`，各带 `-container` 和 `on-…-container` | 待执行灰、处理中蓝、待跟进琥珀、待验收紫、已完成绿：看板列头圆点、状态标签、拖动色条 | 只标状态 |
| 数据 | `chart-1…8`、`chart-seq-1…5`、`chart-div-*` | 只在图表里区分系列 | 只在图表内 |
| 荣誉表面 | `brand-ink-*` + `brand-gold*` | 深色荣誉、品牌时刻：登录页、获奖封面、分享预告海报、讲者卡、深色图表标注 | 每屏最多一块 |

**表面四层**（白卡片放在白画布上，靠发丝边和 `shadow-card` 浮起）：

| 层 | token | 用于 |
| --- | --- | --- |
| 画布 | `background`（#FFFFFF） | 页面底，含工作台模块内容区 |
| 卡片 | `surface-container-lowest`（#FFFFFF）+ `outline-variant` 发丝边 + `shadow-card` | 卡片、输入框、浮层 |
| 侧栏 | `surface`（#FAFAFA），不透明、不加毛玻璃 | 左侧导航 |
| 内凹 | `surface-container-low`（#F4F4F5），无边框 | 卡内分区、表头、看板列、分段槽 |

更深的 `surface-container` / `-high` / `-highest` 只用于轨道、计数胶囊和嵌套更深的底。

**文字四级 + 禁用**：`on-surface`（#09090B，标题、正文、当前项）→ `on-surface-secondary`（#36363C，导航、页签、表单标签、表头、分页）→ `on-surface-variant`（#4E4E57，计数、时间、元数据）→ `on-surface-faint`（#63636D，占位、安静图标）；禁用用 `on-surface-disabled`（#A1A1AA）。不再给文字叠透明度，不拿 `outline` 当文字色。

**边框三级**：分隔线和卡片用 `outline-variant`（#EDEDF0）；输入框、下拉触发器、次要按钮用 `outline-field`（#CFD0D6）；复选框、单选、关闭态开关等裸控件用 `outline-control`（#909098，≥3:1）；悬停、聚焦加深用 `outline`（#71717A）。不再叠透明度。

**悬停与选中**：一律墨色叠加，不上颜色——悬停 `rgb(var(--c-on-surface) / .045)`，选中 `/ .07`。

用法规则：

1. **卡里不套卡**：卡片里不放带边框的白卡片，改用内凹分区。
2. **琥珀只给「去做」**：主按钮（`primary` 底 + `on-primary` 字，hover `primary-container`）、提醒卡、进度。白底上的品牌色文字用 `on-primary-tint`，绝不用 `primary`（白底上约 1.5:1）。导航选中、控件状态都不用琥珀。例外：拖动卡片对准能放的位置时，落点和手里的卡片用 `primary` 边框、`primary-tint` 底、`on-primary-tint` 字，松手即消失。
3. **提醒卡**：每屏最多一张，`primary-tint` 底 + `primary` 45% 描边，只用于需要人限期处理的状态（提报中、即将截止、待验收）；状态结束后回到普通卡片。同一张卡里的其他小格用内凹灰。
4. **控件的值和状态一律墨色**：开关开启、复选框、单选、滑轨已填部分。
5. **状态色五个角色**：实色（`success`，点和图标）、深字（`on-success-container`）、浅底（`success-container`）、浅边（`success-border`）、实底上的字（`on-success`，只配危险按钮等实底）。状态色必须配图标或文字，不做装饰，不铺满卡片。`warning` 偏橙，表示「小心」，与琥珀的「去做」分开。中性说明（提示、帮助、链接）用 `info`。
6. **图表**：白底图表单系列用 `chart-1`（琥珀）并加浅面积填充；对比用 `chart-2`（墨色）；历史、其他、基线用 `chart-3`（灰）；更多系列按顺序取 4–8。好坏用发散色：对业务有利用 `chart-div-pos`，不利用 `chart-div-neg`（采购涨价属不利，胶囊仍用 `error-container` / `on-error-container`，跌价对应 `success`）。热力、密度用顺序色。数据色不出图表。
7. **品牌金**只出现在深色荣誉表面、深色图表标注和标志上，不上白色界面；深色表面内的金色装饰（细网格、光晕、金条、光环）按设计稿保留。荣誉表面的「墨色渐变 + 金色细网格」共用 `airesults.css` 的 `--honor-surface`。

### 深色主题（Dark · 琥珀）

深色主题与浅色共用同一套 token 名，只换值；**品牌色不变**，依旧是琥珀黄 `primary` + 深炭墨字 `on-primary`。

- **底色来自品牌标志**：画布 `background` = 标志方圆的 `brand-ink-bottom`（#0B0F17），让黑金品牌在深色下自然延伸。
- **层级靠明度**：深色里卡片 `surface-container-lowest`（#171C26）比画布亮，侧边栏/看板列 `surface-container-low`（#0F141C）介于两者之间；越「高」的层越亮。
- **hover 方向反转**：浅色主按钮 hover 加深到 #EAB308，深色提亮到 #FDE047（同一个 `primary-container`）。
- **当前导航**：与浅色一致，用墨色叠加（深色下叠加白色，比例同浅色）。`primary-tint` 暗底（#2A2410）与亮金字 `on-primary-tint`（#FDE047）只留给提醒卡。
- **2026-12-15 的浅色改版**（纯白画布、Zinc 中性灰）只改了浅色值；深色中性灰仍是原冷蓝灰，新增的 `info`、`ai`、`*-border`、`chart-*`、`on-surface-secondary/faint/disabled`、`outline-field/control` 已给出暂定深色值。开放深色主题前要按同样层级重新校准一遍。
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

- **卡片**：`radius-md`（12px），白底 + `outline-variant` 发丝边 + `shadow-card`（Tone 两层细阴影）。hover 时边框加深到 `outline`，不放大、不抬升。
- **侧边栏**：不透明 `surface`（#FAFAFA）+ `outline-variant` 右缘 + `shadow-sidebar-edge`，不加毛玻璃。顶栏 `surface-container-lowest` 80% + `backdrop-blur-xl` + `shadow-chrome`。
- **字段**：静止 `shadow-field-trough`（极浅内凹），聚焦加 `shadow-field-ring`。
- **弹层**：`shadow-overlay`。

### 统一变量（2026-12-15 第三批 3C）

- **禁用**：不叠透明度。按钮与下拉触发的文字、图标改为 `on-surface-disabled`，去掉阴影；主按钮（含发送按钮）改 `surface-container` 灰底，次按钮描边改 `outline-variant`。只有整块停用的容器（权限列表、上传区）保留 `opacity: .5`。光标用默认箭头。
- **遮罩两档**：`--scrim-light`（`on-surface` 16%）用于抽屉、侧滑面板、手机端侧栏；`--scrim-heavy`（24%，Tone scrim）用于模态对话框、确认框、系统设置。图片预览是灯箱，保留 32% 加模糊。遮罩不加毛玻璃。
- **表格行高两档**：`--row-h` 62px（台账、分布表、任务列表、运行记录），`--row-h-compact` 46px（导入预览等单行表）。由内容撑开的表格（Markdown 表、成果列表）不设行高。表格分隔线一律 1px `outline-variant`，不再叠透明度。
- **状态胶囊**：全圆角，内边距 `space-0_5` × `space-2`，圆点 6px，图标与文字间距 `space-1_5`，字体 `label-sm`。成功、提醒、出错三种语义色各模块一致（AI成果共享补了出错色）。
- **标签（chip）**：可移除、可点的标签与控件同圆角 `radius-default`；只读的元信息标签用 `radius-sm`；状态胶囊才用全圆。
- **空状态**：只写一句事实，最多配一个操作。大号用于页面主区和卡片主体（最小高 `--empty-min-h` 180px），小号用于表格空数据和次要卡片（`--empty-min-h-sm` 120px），两者都在所在区块里水平、垂直居中；只有下拉和搜索结果里的「无结果」用靠左的行内样式。筛选导致的空结果配「清除筛选」。图表占位按图表高度，不在此列。
- **图表高度**：同排卡片被另一张撑高时，图表铺满卡片剩余高度（画布量宽和高），最矮 248px，窄屏 180px。
- **进度条**：高 6px、全圆角、轨道 `surface-container`；对比用的数据条按图表规则，不在此列。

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

只动 `transform`、`opacity` 和颜色。手感参照 Tone UI：按下快、松开慢并带极小回弹，浮层从触发点方向弹出、关闭更快。变量在 `src/styles.css` 根部，2026-12-15 起按下表使用（原 `--motion-press` / `--motion-fast` / `--motion-enter` / `--motion-drawer` 保留给既有消费者）：

| 变量 | 值 | 用于 |
| --- | --- | --- |
| `--motion-instant` | 75ms | 按下瞬间的颜色变化 |
| `--motion-press-in` | 90ms + `--ease-out` | 按下缩小 |
| `--motion-micro` | 110ms + `--ease-out` | 悬停、边框、焦点环等颜色过渡 |
| `--motion-press-out` | 200ms + `--ease-press-release` | 松开回弹 |
| `--motion-dismiss` / `--motion-exit` | 120ms + `--ease-out` | 菜单、对话框退场 |
| `--motion-surface` | 220ms | 菜单、弹层进场（`--ease-spring-snappy`）；对话框进场（`--ease-dialog`） |
| `--motion-spring` | 340ms + `--ease-spring-snappy` | 分段滑块、开关滑块等位移 |
| `--motion-fast` | 160ms + `--ease-out` | 折叠展开收起、箭头旋转 |
| `--motion-page` | 180ms + `--ease-out` | 同级内容切换淡入（设置分区、空状态、加载完成），不位移 |
| 形变（View Transition） | 打开 220ms + `--ease-dialog`；关闭 180ms + `--ease-drawer` | 元素原地变成弹层再缩回（侧栏搜索按钮 ↔ 搜索框）。圆角随外框过渡；旧画面先淡出（打开 75ms、关闭 120ms），新画面 160ms 淡入，关闭时晚 60ms |

弹簧曲线用 CSS `linear()` 采样（不支持时退回同名 `cubic-bezier`），过冲约 0.3%（snappy）到 1.5%（press-release），肉眼只感到「落定」，不晃。

按压比例 `--press-scale`：普通按钮 .98，图标按钮 .95。菜单打开从 `translateY(-4px) scale(.95)` 到原位，关闭到 `scale(.97)` 并淡出；对话框从 `translateY(6px) scale(.96)` 进场，退场 `scale(.98)`。系统减少动态效果时：按压不缩放，菜单与对话框只淡入淡出，位移与弹簧关闭。

补充规则（2026-12-15 第三批 3A）：

- **折叠**：内联展开用 `.ui-collapse`（`data-open` + `inert`，grid 行高 0fr↔1fr）或 `<details class="ui-fold">`（`::details-content` 高度过渡），160ms 展开、110ms 淡出；不用 JS 量高度。箭头一律 160ms 旋转：内联展开用向右箭头转 90°，下拉弹层用向下箭头转 180°。
- **弹层**：`<details>` 里的小弹层与菜单同一套（220ms 弹出、120ms 收起，`::details-content` 保留 120ms 供退场）；随 React 条件挂载的弹层只做进场。
- **行悬停**：列表行、表格行、卡片描边的悬停变化统一 110ms 渐变；高频键盘高亮与筛选结果刷新不加动效。
- **获奖名单揭晓**：全系统唯一的整屏动效（`airesultsReveal`，约 5 秒，固定浅色）。只在结果公布后第一次打开概览时播一次，点一下跳过，可以重播；只动 `transform` 和 `opacity`，减少动态效果时直接显示名单。其他页面不照搬。
- **内容切换**：同级切换只淡入不位移；页内提示和结果块出现时 220ms 淡入并上移 4px。加载提示延迟 150ms 才出现，快速加载不闪。
- **页签**：下划线指示条在页签之间滑动（340ms 弹簧），首次显示不播放。
- **复制**：成功后对勾弹出，和「已复制」连成一块灰底小标签（勾在左、字在右，自己的消息靠右时往左展开，外观相同），从图标处展开（180ms），占住点赞、倒赞的位置，只有这两个淡出；1.5 秒后缩回图标。失败时同样展开写明原因，停 4 秒。旁边的按钮不挤动。
- **生成图片**：只在带图表的聊天回复上出现，图标在「复制」右边，复制成功的小标签展开时，淡出的是它和点赞，倒赞不动。弹窗先显示「正在排版」，成图后淡入；触屏提示长按，电脑提示右键并给「下载图片」。图片固定按 680px 宽排版，表格更宽时加宽，不随屏幕变。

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

产品名统一为「AI小组」，标志统一为下面的积木标志（2026-12-21 起取代黑金晶体标志）。命名与替换范围见 IMPLEMENTATION.md「产品名与标志」。

文件见 `assets/ai-xiaozu-mark.svg`，用法见 `assets/README.md`。**石板灰蓝方圆**（左上角柔光的径向渐变、顶部细高光边）中央放**上下两块 2×2 积木**：下块实心黄色，上块透明亮黄，下方带柔和投影。源文件与各尺寸 PNG/ICO 在 Daily「2026-12-21-AI小组图标/03_交付成果」。

- 侧边栏：32×32 标志 + `title-md` 字标「AI小组」。
- 登录页：56×56 标志 + 「登录 AI小组」，毛玻璃认证卡 `radius-xl`。
- 聊天助手回合：16×16 标志。
- **克制原则**：标志配色只用于标志与入口焦点，不要铺到卡片、页头或背景上。

### 「问 AI」虹彩球

虹彩球是 AI 的统一标识，只用在三处：「问 AI」入口；让 AI 动手的按钮和它的说明卡（「AI 修改」按钮里 16px，卡片前 20px），不用星星类图标；和让 AI 修改内容的输入框（20px，放在输入框左侧，输入框有标题时放在标题前，处理时用 `workbench-ai-orb-flow` 流动，减少动态效果时静止）。唯一的延伸是「AI 正在改」的边缘光：被改的模块沿内边缘亮一圈同色柔光（1px 细线加向内淡出的光，左上青、中间靛、右下粉），原地缓慢明暗，不转动、不外溢，改完淡出；减少动态效果时静止。黄色仍只表示「选中」和「改过」。其他地方不出现彩色渐变。

「问 AI」入口：白色胶囊（`radius-full`、`control-md` 高）内放 20px 虹彩球（`ai-orb-cyan` → `ai-orb-indigo` → `ai-orb-pink`，左上高光），外加 `shadow-ai-orb` 冷靛蓝光晕，深色文字「问 AI」。除此以外，工作台/弹窗内的 AI 推理态只用一个琥珀小圆点 + 耗时文字。

## 组件

组件规范见 [COMPONENTS.md](COMPONENTS.md)：Button、Badge、Card、NavItem、ListItem、SegmentedControl、Switch、Field、SearchInput、Slider、Menu、Dialog。真实写法以参考页面为准（见 [REFERENCE_PAGES.md](REFERENCE_PAGES.md)）。

## 已定决策（不要回退）

| # | 决策 | 写法 |
| --- | --- | --- |
| 1 | 深色主题以琥珀为主色，弃用旧的蓝色 dark 色板 | `<html class="dark">`；本项目暂不开放切换，见 IMPLEMENTATION.md |
| 2 | `inverse-primary` 浅色 `#FACC15`、深色 `#854D0E`；品牌与界面色不用蓝色 | 例外：说明色 `info`、图表色 `chart-7`、项目颜色（见 15） |
| 3 | 间距 4px 步进，含半格 0.5/1.5/2.5/3.5 `var(--space-2_5)`、`var(--space-3_5)` |
| 4 | 卡片圆角 12px；16px 只给浮层（模态框、抽屉、AI 输入框） | 卡片 `var(--radius-md)`，浮层 `var(--radius-lg)` |
| 5 | 所有控件圆角 8px | `var(--radius-default)` |
| 6 | 图标四档 14/16/18/20px | lucide `size` 只取 14、16、18、20 |
| 7 | 控件高度三档 28/32/40px；40px 只用于登录等独立表单 | `--control-sm`、`--control-md`、`--control-lg`；不要 34、36、38、42px |
| 8 | 删除 `tertiary` 色 | 不存在 `--c-*tertiary*` |
| 9 | 最小字号 `caption` 12px | `font: var(--type-caption)` |
| 10 | 产品名改为「AI小组」，标志改为黑金晶体标志 | 见 IMPLEMENTATION.md 第 9 节 |
| 11 | 键盘焦点环用 `on-primary-tint`，不用琥珀 `primary`（琥珀在白底上约 1.5:1，看不清）；输入框类字段改用「边框加深到 `outline` + `shadow-field-ring`」，鼠标点入也显示 | `outline: 2px solid rgb(var(--c-on-primary-tint))` |
| 12 | 菜单与下拉面板圆角统一 12px（含原 14px 的上传加号菜单） | `var(--radius-md)` |
| 13 | 触屏设备可点区域至少 44px，看得见的控件仍按 28/32/40px（2026-12-16 扩到所有触屏设备） | `@media (pointer: coarse)` 下用透明内边距或伪元素扩展点击区，不放大控件本身 |
| 14 | 开关开启态用深色 `on-surface`（照参考页 `5.html`），轨道只用一档尺寸 | 见 COMPONENTS.md「Switch」 |
| 15 | 项目颜色（蓝、绿、琥珀、紫、玫红、岩灰六种）是用户保存的数据色，不受「无蓝色」限制 | 列为例外，见 IMPLEMENTATION.md 第 7 节 |
| 16 | 任务状态按含义归入四类状态色 | 见 COMPONENTS.md「Badge」 |
| 17 | 分段控件、单选、按钮保留各自现有的无障碍语义，只换外观 | 见 COMPONENTS.md「SegmentedControl」 |
| 18 | 画布改为纯白，中性色换为 Zinc（去蓝调）；表面四层、文字四级、边框三级 | 见上文「颜色」，2026-12-15 |
| 19 | 导航选中与悬停用墨色叠加（7% / 4.5%），不用琥珀 | `.nav-row.is-active` 等，见 COMPONENTS.md「NavItem」 |
| 20 | 手机上下拉菜单改为底部面板，面板里每项至少 48px，左图标、右勾选（2026-12-16） | `WorkbenchOptionMenu` 在 `useSheetMode()` 下渲染 `[data-sheet]`，见 IMPLEMENTATION.md 第 5 节 |
| 20 | 控件的值和状态一律墨色，包括滑轨已填部分；成果评审的打分滑轨例外，用琥珀 | 界面字号、推理强度滑轨 |
| 21 | 新增说明色 `info`、AI 色 `ai`、状态浅边 `*-border`、图表色板 `chart-*` | tokens.json |
| 22 | 品牌金只在深色荣誉表面与深色图表标注，装饰按设计稿保留，不按「一个焦点」收敛 | 用户 2026-12-15 看过收敛版后决定恢复 |
| 23 | 动效按 Tone 手感：按压 90/200ms、浮层 220ms 弹簧、退场 120ms | 见上文「动效」 |
| 24 | 可以新增 token，但先写进本文件或 COMPONENTS.md 并经用户确认 | 取代原「不新建 token」 |
| 25 | 任务五个状态各用一色，新增 `stage-*`；拖动时卡片底部用同色淡彩底 | 用户 2026-12-26 选定「淡彩底」 |
