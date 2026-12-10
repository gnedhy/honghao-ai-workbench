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

## Button

按钮统一 32px 高（`control-md`）、`radius-default` 圆角、`label-lg` 文字，用主动动词命名。

| 变体 | 外观 | 用于 |
| --- | --- | --- |
| primary | `primary` 底、`on-primary` 字、`shadow-primary-rim`；hover `primary-container` | 每个视图最多一个主操作：去处理、创建任务 |
| with-icon | primary + 16px 前置图标 | 新建类操作 |
| secondary | `surface-container-lowest` 底、`outline-variant` 边、`label-sm` 字 | 筛选、下拉、次要操作 |
| icon | 32×32 透明，图标 `on-surface-variant`；hover `surface-container` | 工具栏：搜索、通知、帮助。必须带 `aria-label` |
| ai-orb | 白色胶囊 `radius-full`、20px 虹彩球、`shadow-ai-orb` | 只用于「问 AI」入口 |
| danger（文字） | 透明底、`error` 字；hover `error-container` | 菜单内的退出、删除 |

- 圆角一律 `radius-default`（8px）。现有 `.primary-button` 9px、`.round-action` 圆形（保留圆形，属 `radius-full`）。
- 状态：hover 120ms ease-out 换色；按下 `scale(0.98)`；focus-visible 2px `on-primary-tint` 环。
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
  - 本项目任务有 9 种状态：迁移时先列出「状态 → 类别」对照表交用户确认，再改；状态文案与含义不变。
- **带图标**：前置 `icon-xs`（14px）图标代替状态点，如「3 个附件」。
- **numeric**：`surface-container` 底、`on-surface-variant` 字、`tabular-nums`，带量词（「4 个任务」「2 项」）。
- **dot**：8px `error` 红点，叠在图标按钮右上角，必须配 `role="status"` 与 `aria-label`。
- 使用方提供：文字、状态类型。

## Card

卡片是工作台的基本容器：`surface-container-lowest`（95% 不透明 + `backdrop-blur-md`）、`outline-variant` 发丝边（80%）、`radius-md`（12px）、`shadow-card`。

- **任务卡**（看板）：内边距 14px，纵向间距 10px；顶部状态胶囊，`title-md` 标题，`body-sm` 描述，底部 `label-sm` 项目名 + `mono-sm` 日期。整卡可点击，hover 只把边框加深到 `outline`。
- **提醒条**：内边距 16px，左侧 `label-sm` 眉题 + `headline-md` 标题 + `body-sm` 说明，右侧一个 `control-md`（32px）主按钮，与页面其他主按钮同高。
- **看板列**（卡片的容器）：`surface-container-low` 75%、`radius-md`、内边距 12px，不加阴影。
- 圆角：卡片与外面的看板列同为 `radius-md`（12px）。
- 不要：彩色底卡片、左侧色条卡片、hover 放大。
- 使用方提供：内容与点击处理。

## NavItem

左侧导航项：18px 图标 + `body-md` 文字，内边距 8px 12px，`radius-default`，间距 10px。

- 默认：`on-surface-variant`。
- hover：`surface-container` 底、`on-surface` 字，120ms。
- 圆角始终是 `radius-default`（8px），当前态也不变（现有 9px 改为 8px）。
- 当前（`aria-current="page"`）：`primary-tint` 底、`on-primary-tint` 字、文字升为 `label-lg`、图标 `strokeWidth={2}`、`shadow-nav-active` + 1px `primary` 25% 描边。
- 侧边栏容器：宽度保留本项目现有 292px，`surface-container-low` 80% + `backdrop-blur-2xl`，右缘 `shadow-sidebar-edge`。
- 使用方提供：图标名、文字、链接、是否当前。

## ListItem

列表行：内边距 10px 12px，`radius-default`，行间距 4px，hover `surface-container-low`。

- **interactive**：前置 18px 图标 + `body-md` 文字，尾部 chevron 或 `mono-sm` 计数。
- **two-line**：`title-md` 标题 + `body-sm` 元数据（人 · 时间，时间用 `mono-sm`）。
- **trailing-action**：尾部放一个主按钮或次要按钮（如「去处理」）。
- 使用方提供：图标、文字、元数据、尾部内容。

## SegmentedControl

视图切换：`surface-container-low` 槽 + `outline-variant` 边、内边距 2px、`radius-default`；选项 `radius-sm`、`label-sm`。

- 选中：`surface-container-lowest` 底、`on-surface` 字、`shadow-control`。
- 未选中：透明、`on-surface-variant`，hover `on-surface`。
- 图标版：选项 `control-sm`（28px）见方，图标 `icon-md`（18px）。
- 无障碍语义沿用各处现有实现，只换外观：`SegmentedControl.tsx` 已是 `tablist`／`tab` + `aria-selected` + 方向键与 Home/End（部分消费者关联 `tabpanel`）；反馈类型的原生单选、排行与台账里复用 `.sliding-segments` 的 `aria-pressed` 按钮保持原样。滑动指示底与 200ms 位移、减少动态效果保护保留（DESIGN.md 2026-09-12 约定）。本规范只改外观：槽和选中底的颜色、圆角、阴影换成上面的 token；「浅灰槽 + 白色选中底」与原约定一致。
- 使用方提供：选项列表、当前值、切换处理。

## Switch

开关：开启态轨道 `on-surface`（深炭墨）、关闭态 `surface-container-highest`，滑块 `surface-container-lowest` + `shadow-control`，照参考页 `5.html` 的设置页主开关。

- 轨道全站只用一档尺寸（取 `5.html` 设置页主开关那档），不按位置大小不一；点击区域另外保证（桌面不小于 32px，手机 44px）。
- 禁用 40% 不透明；忙碌状态沿用现有实现。焦点环同按钮。
- 实现入口：`src/components/Switch.tsx`；选中与禁用、忙碌的行为不变。

## SearchInput

搜索框：高 `control-md`、宽 240px、`radius-default`、`surface-container-lowest` 底 + `outline-variant` 边，左侧 16px 搜索图标，`body-sm` 文字。

- 占位符与图标：`on-surface-variant`；占位符写清范围（「搜索任务、项目或会话」）。
- 聚焦：2px `on-primary-tint` 焦点环（沿用现有 `:focus-visible` 与 `data-input-modality` 规则）。
- 使用方提供：占位文案、值、输入处理。
