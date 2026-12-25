# 组件规范

每个组件的规格与状态。颜色、圆角、阴影、尺寸全部使用 token 名（见 DESIGN_SYSTEM.md 与 tokens.json），CSS 写法见 IMPLEMENTATION.md。

**本项目的实现入口**（改外观就改这里，不要另起一套组件；行为、ARIA、请求与权限保持现状，见 `docs/components.md`）：

| 规范组件 | 本项目入口 |
| --- | --- |
| Button | `src/styles.css`：`.primary-button`、`.secondary-button`、`.icon-button`、`.round-action`、`.header-action` |
| Badge | 各模块的状态胶囊与计数（`WorkbenchSurface.module.css`、`src/tasks/*`、`.environment-badge`），先 `rg` 定位 |
| Card | `WorkbenchLayout.tsx` → `DashboardPanel`、`src/tasks/BoardColumn.tsx` 任务卡、`PriceCards.tsx`；菜单与下拉面板也按卡片圆角 12px |
| Switch | `src/components/Switch.tsx` |
| NavItem | `src/components/Sidebar.tsx`：`.nav-row`、`.workbench-page-row` |
| ListItem | `.conversation-row`、`.project-row`、`.project-thread`、`TaskPanelRows.tsx` |
| SegmentedControl | `SegmentedControl.tsx`：`.segmented-control`、`.sliding-segments` |
| SearchInput | `src/components/SearchField.tsx` |
| Field | 各处 `input` / `textarea` / `select`：`src/styles.css` 末尾「字段家族」统一内凹与聚焦 |
| Slider | `.ui-font-range`（界面字号）、`.effort-track`（推理强度）、`.rv-slide`（评审打分） |
| Menu | `WorkbenchMenus.tsx` → `WorkbenchOptionMenu` 等（`WorkbenchSurface.module.css` 的 `.columnMenu`） |
| Dialog | `.settings-dialog`、`.feedback-dialog`（`@keyframes dialog-in`）；抽屉见 `DrawerPanel` |
| Toast | `src/components/Toaster.tsx`：`toast(message, { tone, action, duration })`，`<Toaster/>` 挂在 `main.tsx` |
| Tooltip | `src/components/Tooltip.tsx`：触发元素写 `data-tooltip`，`<TooltipLayer/>` 挂在 `main.tsx`；说明卡外观 `.ui-tooltip-surface` |
| Spinner | `LoaderCircle` + `.run-activity__spinner` / `.composer__busy` / `WorkbenchSurface` 的 `.loadingSpinner`，转速 `--spin-duration` |
| Skeleton | `WorkbenchLoading` 的 `skeleton="list" \| "text"`；`.ui-skeleton`、`.ui-shimmer-text` |
| Checkbox / Radio | 原生 `input`，`src/styles.css` 末尾统一自绘 |
| 改动标记（AccessMark） | `src/components/AccessList.tsx`：`.access-mark`；列表本身「我的账号」和「确认权限」共用 |
| 弹窗内展开编辑 | `src/components/AccessConfirmDialog.tsx`：`.access-notice` |
| AI 修改输入框（AiAsk） | `src/components/AccessConfirmDialog.tsx`：`.access-ai-ask` |
| Collapse | `.ui-collapse`（`data-open` + `inert`）、`<details class="ui-fold">` |

## Button

按钮统一 32px 高（`control-md`）、`radius-default` 圆角、`label-lg` 文字，用主动动词命名。

| 变体 | 外观 | 用于 |
| --- | --- | --- |
| primary | `primary` 底、`on-primary` 字、`shadow-primary-rim`；hover `primary-container` | 每个视图最多一个主操作：去处理、创建任务 |
| with-icon | primary + 16px 前置图标 | 新建类操作 |
| secondary | `surface-container-lowest` 底、`outline-field` 边、`label-sm` 字；hover `surface-container-low` 底 | 筛选、下拉、次要操作 |
| icon | 32×32 透明，图标 `on-surface-variant`；hover 墨色 6% 叠加 | 工具栏：搜索、通知、帮助。必须带 `aria-label` |
| ai-orb | 白色胶囊 `radius-full`、20px 虹彩球、`shadow-ai-orb` | 胶囊只用于「问 AI」入口；让 AI 修改内容的输入框、AI 说明卡放 20px 虹彩球，「AI 修改」按钮放 16px，都不用胶囊 |
| danger（文字） | 透明底、`error` 字；hover `error-container` | 菜单内的退出、删除 |

- 圆角一律 `radius-default`（8px）。现有 `.primary-button` 9px、`.round-action` 圆形（保留圆形，属 `radius-full`）。
- 状态：hover 换色 `--motion-micro`（110ms）；按下 `--motion-press-in`（90ms）缩到 `--press-scale`（普通 .98、图标 .95），松开 `--motion-press-out`（200ms）+ `--ease-press-release` 回弹；primary、secondary、icon、round-action 统一。focus-visible 2px `on-primary-tint` 环。减少动态效果时不缩放。
- 尺寸三档：`sm` 28px（`control-sm`，紧凑工具栏、分段控件内）、`md` 32px（`control-md`，默认，工作台内所有按钮）、`lg` 40px（`control-lg`，只用于登录等独立表单）。现有 34px（`.icon-button`、`.header-action`）、38px（`.primary-button`）改为 32px；登录页 42px 改为 40px。
- 使用方提供：文字、可选 lucide 图标、点击处理。
- 现有主按钮是近黑底白字；改为琥珀底时文字必须换成 `on-primary`（深炭墨），白字在琥珀上对比度不够。

## Badge

状态与计数的胶囊标签，`radius-full`、`label-sm`，内边距 2px 8px。

- **status**：淡底 + 深字 + 6px 状态点。颜色只表达状态，不做装饰。按含义归类：
  - 已完成、已启用、已通过 → `success`
  - 受阻、失败、已拒绝 → `error`
  - 需要人处理（待承接、待验收、待确认等） → `warning`
  - 其余（待执行、进行中、草稿、已归档等） → 中性（`surface-container` 底、`on-surface-variant` 字、`outline` 点）
  - 中性说明（提示、帮助） → `info`；AI 生成 / AI 在工作 → `ai`
  - 提示条（整条横幅）用浅底 + 浅边：`*-container` 底、`*-border` 边、`on-*-container` 字，前置 16px 状态图标。
  - 本项目任务有 9 种状态：迁移时先列出「状态 → 类别」对照表交用户确认，再改；状态文案与含义不变。
- **新消息角标**：红色只表示有新消息。`news` 底、`on-news` 字，数字 600；20px 高，一位数正圆，两位数起为胶囊（左右 6px），超过 99 显示 99+；首页卡片用 24px。压在卡片或标签边上时外圈 2px 底色。侧栏平时是 6px 点，在名字后 8px 处垂直居中，悬停或键盘聚焦时放大成数字。行内标签「N 人新回复」用 `news-container` 底、`on-news-container` 字、`news` 圆点。出错仍用 `error`，两者不混用。
- **带图标**：前置 `icon-xs`（14px）图标代替状态点，如「3 个附件」。
- **numeric**：`surface-container` 底、`on-surface-variant` 字、`tabular-nums`，带量词（「4 个任务」「2 项」）。
- **dot**：8px `error` 红点，叠在图标按钮右上角，必须配 `role="status"` 与 `aria-label`。
- 使用方提供：文字、状态类型。

## Card

卡片是工作台的基本容器：`surface-container-lowest` 白底、`outline-variant` 发丝边、`radius-md`（12px）、`shadow-card`，放在白色画布上。

- **任务卡**（看板）：内边距 14px，纵向间距 10px；顶部状态胶囊，`title-md` 标题，`body-sm` 描述，底部 `label-sm` 项目名 + `mono-sm` 日期。整卡可点击，hover 只把边框加深到 `outline`。
- **提醒条**：内边距 16px，左侧 `label-sm` 眉题 + `headline-md` 标题 + `body-sm` 说明，右侧一个 `control-md`（32px）主按钮，与页面其他主按钮同高。
- **看板列**（卡片的容器）：`surface-container-low` 75%、`radius-md`、内边距 12px，不加阴影。
- 圆角：卡片与外面的看板列同为 `radius-md`（12px）。
- **卡内分区**（卡里的小格、统计块、表头）：内凹 `surface-container-low`，无边框；不要在卡片里再放带边框的白卡片。
- **提醒卡**：每屏最多一张，`primary-tint` 底 + `primary` 45% 描边，只用于需要人限期处理的状态；状态结束后回到普通卡片。
- 不要：彩色底卡片（提醒卡除外）、左侧色条卡片、hover 放大。
- 使用方提供：内容与点击处理。

## NavItem

左侧导航项：18px 图标 + `body-md` 文字，内边距 8px 12px，`radius-default`，间距 10px。

- 默认：`on-surface-variant`。
- hover：墨色 4.5% 叠加、`on-surface` 字，`--motion-press`。
- 圆角始终是 `radius-default`（8px），当前态也不变。
- 当前（`aria-current="page"` / `.is-active`）：墨色 7% 叠加、`on-surface` 字、字重 500，不加描边和阴影，图标不染色（2026-12-15 起，取代原琥珀当前态）。工作台子导航、会话与项目列表、设置对话框左侧导航同样。
- 侧边栏容器：宽度保留本项目现有 292px，不透明 `surface`（#FAFAFA），右缘 `outline-variant` + `shadow-sidebar-edge`。
- 使用方提供：图标名、文字、链接、是否当前。

## ListItem

列表行：内边距 10px 12px，`radius-default`，行间距 4px，hover 墨色 4.5% 叠加，当前行墨色 7% 叠加。

- **interactive**：前置 18px 图标 + `body-md` 文字，尾部 chevron 或 `mono-sm` 计数。
- **two-line**：`title-md` 标题 + `body-sm` 元数据（人 · 时间，时间用 `mono-sm`）。
- **trailing-action**：尾部放一个主按钮或次要按钮（如「去处理」）。
- 使用方提供：图标、文字、元数据、尾部内容。

## SegmentedControl

视图切换：`surface-container-low` 槽 + `outline-variant` 边、内边距 2px、`radius-default`；选项 `radius-sm`、`label-sm`。

- 选中：`surface-container-lowest` 底、`on-surface` 字、`shadow-control`。
- 未选中：透明、`on-surface-variant`，hover `on-surface`。
- 图标版：选项 `control-sm`（28px）见方，图标 `icon-md`（18px）。
- 无障碍语义沿用各处现有实现，只换外观：`SegmentedControl.tsx` 已是 `tablist`／`tab` + `aria-selected` + 方向键与 Home/End（部分消费者关联 `tabpanel`）；反馈类型的原生单选、排行与台账里复用 `.sliding-segments` 的 `aria-pressed` 按钮保持原样。滑动指示底保留，位移改为 `--motion-spring`（340ms）+ `--ease-spring-snappy`；减少动态效果保护保留（DESIGN.md 2026-09-12 约定，2026-12-15 调整时长与曲线）。本规范只改外观：槽和选中底的颜色、圆角、阴影换成上面的 token；「浅灰槽 + 白色选中底」与原约定一致。
- 使用方提供：选项列表、当前值、切换处理。

## Switch

开关：开启态轨道 `on-surface`（深炭墨）+ `shadow-field-trough`，关闭态 `surface-container-highest` + `shadow-switch-track`（控件描边 + 内凹）；滑块 `surface-container-lowest` + `shadow-switch-thumb`（多层细阴影）。滑块位移 `--motion-spring` + `--ease-spring-snappy`；按住时滑块按 `scale(1.18, 1.08)` 横向拉伸（关闭态向右、开启态向左展开），松开回弹。

- 轨道全站只用一档尺寸（取 `5.html` 设置页主开关那档），不按位置大小不一；点击区域另外保证（桌面不小于 32px，手机 44px）。
- 禁用 40% 不透明；忙碌状态沿用现有实现。焦点环同按钮。
- 实现入口：`src/components/Switch.tsx`；选中与禁用、忙碌的行为不变。

## SearchInput

搜索框：高 `control-md`、宽 240px、`radius-default`、`surface-container-lowest` 底 + `outline-field` 边 + `shadow-field-trough`，左侧 16px 搜索图标，`body-sm` 文字。

- 占位符与图标：`on-surface-variant`；占位符写清范围（「搜索任务、项目或会话」）。
- 聚焦（含鼠标点入）：外框边框加深到 `outline` + `shadow-field-ring`；内部输入本身不画环。
- 使用方提供：占位文案、值、输入处理。

## Field

文本输入、多行、数字、下拉（有边框的那一类）。

- 静止：`surface-container-lowest` 底、`outline-field` 边、`shadow-field-trough`、`radius-default`，高度按 28/32/40 三档。
- 聚焦（含鼠标点入）：边框 `outline` + `shadow-field-ring`，过渡 `--motion-micro`；不再用 2px 琥珀色描边。
- 外框包着输入的组合（搜索框、输入区、带前缀的价格框）：内部输入设 `--field-ring: none; --field-trough: none`，由外框在 `:focus-within` 显示同样的边框和外环。
- 错误：边框 `error`，下方 `body-sm` 的 `error` 文字说明原因；不只靠颜色。
- 禁用：`on-surface-disabled` 字，底改 `surface-container-low`。

## Slider

界面字号、推理强度等滑轨：轨道 4px，已填部分 `on-surface`（墨色），未填部分 `surface-container-high`；滑块白芯 + `on-surface` 或 `outline-control` 描边。控件的值用墨色，不用琥珀。唯一例外是成果评审的打分滑轨 `.rv-slide`（2026-12-23 定）：分数是页面的主要内容，不是设置项，所以用琥珀渐变，轨道 18px、滑块 28px，只停在评分规则给的分值上；只看时滑轨一样粗，不显示滑块。键盘焦点 2px `on-primary-tint` 环。

## Menu

下拉菜单与浮层面板：白底、`outline-variant` 边、`radius-md`、`shadow-overlay`，选项 `radius-default`，选项 hover 墨色 4.5% 叠加。

- 打开：从触发点方向 `translateY(-4px) scale(.95)` 到原位，`--motion-surface`（220ms）+ `--ease-spring-snappy`，`transform-origin` 跟随方向（向下展开 top，向上展开 bottom）。
- 关闭：`--motion-dismiss`（120ms）淡出并收到 `scale(.97)`；`<details>` 依靠 `::details-content` 的 `content-visibility` 离散过渡多保留 120ms，不支持的浏览器即时收起。
- 用 `@starting-style` + 过渡实现，不用关键帧（关键帧收起时接不上过渡）。减少动态效果时只淡入淡出。

## Dialog

模态对话框：`radius-lg`、`shadow-overlay`。

- 进场 `dialog-in`：`translateY(6px) scale(.96)` 到原位，`--motion-surface` + `--ease-dialog`。
- 退场：`--motion-exit`（120ms）淡出并缩到 `scale(.98)`，期间不可点击。
- 遮罩、焦点归还与退出期限沿用 `useExitTransition` 现有实现。

## Toast

操作结果的短暂确认（Tone toaster）。就地报错仍写在字段或卡片旁；需要用户处理、或要求核对后再操作的提示，不用轻提示。

- 位置：底部居中，距底 `space-6`，最多同时 3 条，新的在下。容器是 `popover="manual"`，每来一条重新置顶，模态对话框打开时也在最上层。
- 外观：`surface-container-lowest`、1px `outline-variant`、`radius-md`、`shadow-overlay`、`body-sm`；左侧 16px 线性图标，成功与说明用 `on-surface-variant`，失败用 `error` 图标并 `role="alert"`。不用彩色大底。
- 时长：3 秒自动消失；带操作（如「撤销」）5 秒。悬停或聚焦时暂停计时。
- 动效：进场 `translateY(8px) scale(.97)` → 原位，220ms + `--ease-spring-snappy`；退场 120ms 淡出到 `translateY(4px) scale(.97)`。

## Tooltip

给图标按钮、帮助图标补一句说明。触发元素必须另有 `aria-label` 或可见文字，提示框不承担无障碍名称。

- 用法：`data-tooltip="说明"`。全局一个浮层，悬停 500ms 或键盘聚焦后出现；刚关掉 300ms 内移到下一个触发点立即出现。按下、滚动、Esc 时收起，触屏不显示。
- 外观：`surface-container-lowest`、1px `outline-variant`、`radius-default`、`shadow-card`、`label-sm`，最宽 280px；优先放在触发点上方，空间不够放下方，贴边时往里收。
- 动效：进场 160ms 淡入 + 220ms 从 `scale(.95)` 弹出；退场 110ms。
- 截断文字的完整内容、数值的完整精度仍用原生 `title`（不是说明，不改）。多行说明卡（权限说明、上下文窗口）用同一外观 `.ui-tooltip-surface`。

## Spinner 与 Skeleton

按 Tone 加载策略分档：150ms 内不显示加载提示（`.ui-loading` 延迟 150ms 淡入）；按钮内操作用加载圈并锁定宽度；列表与正文首次加载用骨架；超过 3 秒的任务显示具体进度。

- 加载圈：`LoaderCircle`，统一 `--spin-duration`（650ms）匀速一圈。运行中、保存中的状态图标也要转。
- 骨架：`WorkbenchLoading skeleton="list"`（5 行，标题条 + 元信息条）或 `"text"`（4 行正文）。条高 12px / 10px，`radius-sm`，底色 `surface-container`，1.6s 扫光，行间错开 80ms；读屏读出 `title`。
- 「思考中」闪光：`.ui-shimmer-text`，只用于 AI 运行中的状态文字，1.8s 匀速。
- 减少动态效果时：骨架不扫光，闪光改为普通文字，加载圈停转。

## Checkbox / Radio

原生 `input` 自绘，不用 `accent-color`。

- 尺寸 16px；复选框 `radius-sm`，单选圆形。未选：1px `outline-control`（≥3:1）+ 白底 + `shadow-field-trough` 内凹；悬停描边加深到 `on-surface-variant`。
- 选中：`on-surface` 墨色底；勾线 160ms 从左向右画出（延迟 30ms），取消 90ms；单选内点 6px 以 340ms 弹簧弹出。部分选中显示横线。
- 禁用：`outline-variant` 描边 + `surface-container-low` 底；已选禁用用 `on-surface-disabled`。键盘焦点 2px `on-primary-tint` 外环（决策 11）。
- 视觉上隐藏、由外层卡片承载状态的输入（色板、图标选择、分段、上传、案例类型）不套用。

## 改动标记（AccessMark）

保存前预览「改了哪些」用，直接标在原有列表的格子里，不另列一份清单。

- 新增：`success-container` 底、`on-success-container` 字的胶囊，前置 14px 加号，写「新增」。
- 取消：名字加删除线，右侧 `surface-container` 底、`on-surface-variant` 字的胶囊写「取消」。不用红色：取消权限是正常操作，不是错误。
- 级别变化：写「提报 → 评审」，`caption` 字号、`on-surface-variant`，保留已开通的勾。没变的不加任何标记。
- 列表标题右侧写「新增 N、调整 N、取消 N」，数字 `mono-sm` + `tabular-nums`。
- 一行两格，手机也是；440px 以下级别变化换到名字下一行。

## 弹窗内展开编辑

弹窗里有可选的附加内容（如通知）时，在弹窗内直接展开，不再叠一层弹窗。

- 勾选框在底部左侧，默认不勾；不能用时禁用，并在下面用 `caption` 写原因。
- 弹窗打开时居中；下面不够展开时才往上让，但不高过背后窗口的上边，离屏幕边至少 24px。位置定好后不再动，勾选后只向下变长，上面已有的内容不移动；展开区放在 `surface-container-low` 底、`radius-md` 的内凹块里，高度过渡 200ms，减少动态效果时直接切换。
- 先显示预览；点「编辑」后标题和正文原地变成输入框，「取消」「保存内容」挨着放在这一块的右上角。有改动才能点「保存内容」；没保存前弹窗的「确定」不能点。

## AI 修改输入框（AiAsk）

放在正在编辑的内容左下方。先是带 16px 虹彩球的「AI 修改」按钮，点开后原位变成一行输入框，前置 20px 虹彩球。

- 输入框高 52px，末端是 32px 圆形发送按钮，上、下、右各留 10px；和上面正文框隔 12px。
- 占位写空着发送会做什么：「按标题改正文，也可以写要求」。不写要求也能发送；标题或正文为空时不能发送。不放示例，也不用 Tab 填入。
- 手机输入字号 16px，占位文字用 `body-sm`，380px 以下用 `caption`，保证整句放得下。
- 修改中发送按钮变为停止。改完清空输入框，不显示提示；出错时在下面用一行 `caption` 写原因。结果只进编辑框，要点「保存内容」才算数。
