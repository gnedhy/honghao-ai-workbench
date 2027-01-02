# 公共组件与交互约定

设置整体在 `src/settings/`：`SettingsWindow.tsx` 是外框和分类，每一类一个文件，共用的行、卡片、开关、保存条在 `ui.tsx`，逐级返回在 `stack.tsx`，样式只有 `settings.css`。AI 配置是 `AIConfig.tsx`，下面接 `AIModels.tsx`、`AIUsage.tsx`、`AIRuns.tsx`；模型接入和预算分别保存，运行监控只读。用户模型选择的请求与权限保留在 `src/chat/ModelSelection.tsx`，通过 Composer 的 `modelControl` 插槽呈现（模型与推理强度合并，工作模式的上下文占用紧邻模型，聊天模式在右侧会话状态的「最近一轮」查看；新建工作在输入框下方提供项目、文件和插件，已有会话通过侧栏「… → 项目」调整归属），不把业务请求放入公共输入组件。规则见 [管理员 AI 配置](business/管理员AI配置.md)。

视觉（颜色、字号、间距、圆角、阴影、图标尺寸）以 [设计系统](../design-system/README.md) 为准；本文件管实现入口、行为与动效。

新增或调整界面前，先查下表，复用现有入口并在实际页面上验证。已有设计与行为直接适配；只有确实无法覆盖的新业务行为或可见效果才需要重新确认。

资料库、技能、已归档会话、任务运行、反馈详情、账号资料及系统设置的 AI 配置、个性化、用户管理和审计首次加载复用 `WorkbenchLayout.tsx` 的 `WorkbenchLoading local`，在所属内容区域居中显示；已有内容的局部刷新保留原布局，通过 `compact` 显示行内旋转提示；按钮、字段值与侧栏小提示保留紧凑文字，错误使用 `PageState` 的错误与重试状态。

## 组件入口

| 用途 | 实现入口 | 可适配内容／实际消费者 |
| --- | --- | --- |
| 确认与放弃修改 | `src/components/Interaction.tsx` → `DiscardChangesDialog` | 标题、说明、按钮、危险／普通确认；设置、资料、反馈、项目、技能、AI成果共享、团队工作 |
| 未保存保护 | 同文件 → `useUnsavedChanges`；`interactionNavigation.ts` | 业务提供 dirty、busy；取消保留输入，确认后继续原导航 |
| 会话输入与项目导航 | `Composer.tsx`／`Sidebar.tsx` | 业务提供正文、busy／只读、项目列表、实际概要及动作；公共组件不创建请求或保存草稿，底部输入与项目上下文复用既有图标及菜单；侧栏内部仅维护页面收起／筛选／五条展开显示；会话菜单由业务onConversationUpdate保存，组件不修改资源归属；业务提供onStop／stopDisabled，执行时右侧动作替换为停止，组件不读取或取消运行，真实消费者为 `ConversationScreen.tsx`／`App.tsx` |
| 回答依据与评测标准 | `src/chat/AnswerEvidence.tsx`、`src/components/FeedbackDialog.tsx` | 聊天与管理员反馈共用依据展示；按需读取、前文继承、失权清除及旧记录降级；使用既有原生折叠与反馈布局，手机单列。管理员在原反馈保存验收标准，再用授权执行记录的运行编号关联复测。详情显示复测回答、结束时间、规则明细与当时依据。标准更新后重新关联，失权后清除详情。 |
| 应用页卡片 | `src/screens/AppGrid.tsx`、`appFlight.ts`；`src/pinnedApp.ts` | 三档大小、右键或长按菜单、拖动改大小、放到导航、进出时卡片和页面互相变形；内容由各应用提供，规则见 [AI成果共享](business/AI成果共享.md#应用页卡片) |
| 工作台二级导航与切换 | `Sidebar.tsx`（`workbenchNav.css`）；页面清单在 `src/workbenchRegistry.ts` → `workbenchPages` | 各工作台共用。新工作台接入：在 `types.ts` 的 `WorkbenchPages` 登记页面名和中文名，在 `workbenchPages` 列出图标，可选 `minLevel`（最低授权等级）和 `ready:false`（没做好，不显示入口），再把页面 id 写进 `scripts/workbench-contracts.json`。侧栏、顶栏的当前页名不用另写；工作台组件按 `page` 渲染。视觉见设计系统 COMPONENTS.md 的 WorkbenchSubNav／WorkbenchSwitcher。消费者：AI成果共享、团队工作 |
| 执行过程 | `src/chat/RunActivity.tsx` | 复用MessageBody展示原生commentary；按item ID合并并用completed对账，命令／文件／等待事件使用简短动作记录。连续的同类动作由 `src/chat/runSteps.ts` 合成一行：显示「共 X 次，Y 次未完成」，文字不动，只有变化的数字原位滚动，来得比动画快时跳过中间数、直接滚到最新值，点开看每一次；进行中超过 8 行才把最早的收成「已完成前 N 步」，点开看全部；步数按合并后的行计，`api/database.py` 的 RUN_STEPS 用同一分类。useConversationExecution同步SSE与历史读取，不另建日志或显示原始推理。 |
| 计划卡片与预览 | `src/chat/PlanCard.tsx`、`src/chat/plans.ts` | 计划回复显示为卡片：标题、开头几行（超出渐隐）、版本与去向（待确认／已调整／已执行），整张可点。点开复用文件预览窗口看全文、全屏、下载 `.md`；待确认的那版底部固定计划确认，与会话底部共用同一份调整意见，执行或调整后窗口关闭，旧版只能看。预览打开时会话底部那张隐藏；正文靠近确认区时渐隐，与会话正文共用同一规则。全屏先平滑铺满页面，再尝试系统全屏（`Drawer` 的 `expandable`，文件预览同用）。计划不自动存入资料库。 |
| 计划确认 | `src/chat/PlanConfirm.tsx` | 计划写好后替换 composer，样式同执行问答：直接执行，或写调整意见再出一版（留在计划模式）；「继续完善计划」收起回到输入框，入口留在输入框上方。计划写好时正在打字则默认收起。目标暂停后的「继续目标」也在输入框上方同一位置。 |
| 执行问答 | `src/chat/ExecutionQuestion.tsx` | ConversationScreen在待回答时替换composer；工作、目标、计划共用。只有一问时点选项即提交；多问时排成一张表单，每问默认选中第一项，可改填文字，一次提交，选择和问题记入过程；跳过传空数组；收起保留草稿，调用方负责重开提醒。选中样式与聊天回复表单、成果评审选定评审稿一致（主色描边、浅黄底）；回答在过程里排成「问的什么｜答案」两列。目标模式的回答并入目标正文，状态显示在输入框的「目标」标签，不在对话里另起一行。权限、幂等与状态由执行接口负责。 |
| 文件附件与成果 | `src/chat/WorkspaceFiles.tsx` | 用户消息附带的文件位于该消息气泡上方并靠右对齐，与模型交付物区分；生成成果按 run_id 关联到助手最终回复，在正文之后、复制操作之前展示；流式最终输出同序，无正文的结束运行保留成果入口。Composer的fileControl／fileChips槽；加号复用WorkbenchOptionMenu，单项上传菜单进入居中确认弹窗，支持文件／目录拖入及选择；资料库复用FileVersions查看、选用及下载。批次／重试／版本与权限在业务Hook维护。 加号菜单12px外框（2026-12-08 随设计系统由14px调整）／8px选项，进退场随菜单统一（220ms 弹出、120ms 收起，见「动效」），避免与上传窗口交叠；上传说明区始终预留两行，异步首读不重新居中；上传窗口CSS复用现有短动效与Drawer关闭生命周期（退出计时统一兼容CSS秒／毫秒）；手机仅淡入、键盘及减少动态效果有保护，拖入覆盖层和首次选用状态轻过渡，不为移除增加等待。 |
| 用户和权限 | `src/settings/People.tsx`、`Person.tsx`、`PersonAccess.tsx`、`access.ts` | 仅管理员。左边按部门找人（分组规则在 `peopleTree.ts`），右边改这个人能用什么，手机先看名单再点进去；保存前先列出新增、调整、取消，可选发企业微信通知（编辑、先发给自己、让 AI 改）。保存和发送由 `Person` 负责，发送失败不影响已保存的权限 |
| 插件与技能详情 | `src/chat/Skills.tsx` | 插件包含技能与连接器页签，默认显示技能。已获技能权限的员工在工作中可使用四个默认启用的内置技能。创建技能会选中 Skill Creator 并进入工作模式。工作输入框和大编辑器复用 `src/components/SkillTextField.tsx`，在光标位置插入带图标的技能引用，发送时携带对应的技能 ID。员工上传或从成果保存的个人及项目技能首次默认启用，之后可在详情中自行开关，重复保存保留原选择。详情复用 Drawer、Switch 和 MessageBody。连接器页签（`src/chat/McpConnections.tsx`）分 MCP、CLI 两组，「重新检测」只管 MCP，放在该组标题右边；CLI 还没有接入。管理员通过 `/api/admin/mcp-connections` 检测 CRM、MES 并展示实际工具清单。 |
| 分段选择 | `SegmentedControl.tsx` | 值、选项、可访问名称及整体 disabled 由业务提供；按选项数量等宽排版，指示底跟随当前项；聊天意图、任务面板、资料库、设置、AI成果共享、团队工作 |
| 抽屉 | `src/components/Drawer.tsx` | 标题、宽度、正文、关闭前检查；`backLabel` 显示标题左侧返回箭头，可用 `onBack` 注入上层配方导航，未提供时关闭子层。返回与关闭共用 busy／关闭前检查和完整退出动效；下层原生抽屉打开时隐藏上层抽屉及遮罩，退出后恢复，上层保持挂载以保留状态，退出下层后按现有抽屉节奏滑入；`panel` 配合 `dock={false}` 使用覆盖式侧栏，工作管理详情与当天事项列表使用该模式，主内容布局保持稳定。AI成果共享、团队工作、资料库、技能、项目 |
| 个性化与指令 | `src/settings/General.tsx`、`Instructions.tsx`；`src/personalization/Personalization.tsx` | 常规设置里的记忆开关、记住的内容和给 AI 的说明；项目侧栏的「项目说明」入口用同一个窗口。说明默认阅读、点了才编辑；用户要求记住的内容逐条列出，可撤销，自动记下的整体清除。回复里的「已更新记忆」用 `src/chat/MemoryUpdates.tsx`，固定跟在过程后面；用户消息用 `src/chat/UserMessage.tsx` |
| 归档的聊天 | `src/settings/Archive.tsx` | 按标题搜，点开只露大概（第一个问题、回复开头和后来还问了什么），「看全部」再读完整内容；恢复、永久删除、全部删除（可中途停下）。侧栏归档入口指向同一页 |
| 关于系统与更新日志 | `src/settings/About.tsx` | 点开才下载更新日志，读不到可以重试；排序规则在 `src/components/changelogOrder.ts` |
| 外观设置 | `src/colorMode.ts`、`index.html` → `src/settings/General.tsx` | 常规设置第一张卡最上面的「外观」：浅色、深色、跟随系统三张小画面卡，默认浅色，只存当前设备；下面一行「界面动画」是开关，存取在 `src/motion.ts`；切换 `html.dark`，`index.html` 里有同规则脚本防止打开时闪白，两处一起改。固定黑底的画面（获奖封面、海报、共享会）和提示气泡在 `.dark` 下单独指定反色 token；弹窗遮罩用 `--scrim-*`，不用文字色调透明。获奖揭晓页固定浅色。 |
| 功能开关 | `src/settings/Features.tsx` | 仅管理员，按需加载；工作台从 `workbenchSettings` 读取。关闭前说明会一起停用哪些；正式环境打开功能仍先进待启用确认 |
| 任务详情侧栏 | `ContextSidebar.tsx` → `src/tasks/TaskDetails.tsx` | 保留原 320px 侧栏与窄屏规则；任务面板用 React portal 将已有详情放入同一侧栏；运行记录共用 `useTaskRuns`，开始／停止复用执行 Hook，阶段卡片展开进度／结果或进入同任务会话；真实消费者为分组卡片、列表任务与运行记录 |
| 任务列表与运行记录展示 | `src/tasks/TaskPanelRows.tsx` | 复用任务面板的字号、状态图标、灰色表头及渐隐滚动；窄容器重排字段。请求、选择与详情出口仍在TaskBoardScreen |
| 折叠与滚动 | `Interaction.tsx` → `useMeasuredContent`、`useFadingScrollbars` | 异步高度、默认展开、收起 inert；设置、资料、帮助、授权记录；任务面板／右侧栏复用useFadingScrollbars，包含自身滚动容器 |
| 单选、多选与操作菜单 | `src/components/WorkbenchMenus.tsx` → `WorkbenchOptionMenu` | 单选、多选、禁用、可选删除和图标；聊天、设置、任务、AI成果共享和团队工作共用。日期选择在 `src/workbenches/workManagementDates.tsx` |
| 窗口与小窗 | `src/components/Window.tsx`、`Pop.tsx` | `Window` 是设置、我的账号、意见反馈共用的外框：电脑居中，手机从底部升起，左上角返回，关之前先问有没有没保存的。`Pop`／`Panel` 从刚点的按钮旁边长出来，用来确认一件事或填一两格；手机上 `Panel` 从底部升起 |
| 通讯录与绑定 | `src/settings/People.tsx`、`Person.tsx` | 最上面一张卡显示名单来源、同步结果和「马上同步」，会停用账号时先确认。没绑定的账号才出现同名建议和找人绑定；没开通的成员点开可以「现在开通」。通讯录接管后不能改部门，只列有人的部门 |
| 团队工作授权 | `src/settings/PersonAccess.tsx` | 在一个人的「能用什么」里选一线、中层、高层和管哪些部门；一线不出现范围 |
| 图片预览 | `src/chat/ImagePreview.tsx`、`imageLens.ts`、`ImagePreview.css`；小图条 `src/components/ImageStrip.tsx` | 聊天回复图片和 AI成果共享各处截图共用。传 `images` 就能在同一处的图片之间切换，`onMove` 回告正在看哪张。宽度 768px 起中间一张正对、两侧倾斜排开，窄屏只显示一张、左右滑动；下方是小图条。滚轮、双指或点一下图片放大，小图条换成比例控制，「恢复」、Esc 或缩回 100% 还原；点图片以外、× 或没放大时按 Esc 退出。100% 指打开时的大小。`ImageStrip` 也用在成果评审的佐证截图下方，不传 `onStep` 时两端按钮只翻页 |
| 回复里的看板与图片卡片 | `src/chat/visualBoard.tsx`、`salesBoard.tsx`、`boardData.ts`、`visualCards.tsx`、`ReplyPanels.css` → `ReplyVisual.tsx`；接口 `api/reply_panels.py` | 模型写 `SalesBoard`、`Board`、`Cards`，页面绘制。`SalesBoard` 的数字由服务器按时段查询，模型不写数字；换时段原地更新，其余时段后台先查好，没查好的在菜单里转圈。看板用「全屏」代替「生成图片」：16:9 画布，内容多就翻页，手机竖屏自动横转。图片由服务器代取，只找回答里写着的名称；读过内部业务数据的回答不联网找图；找不到图放图标 |
| 账号头像 | `src/components/UserAvatar.tsx` | `UserAvatar` 有企业微信头像时显示图片，没有或加载失败时显示姓名首字；尺寸和圆角沿用传入的 className。侧栏、我的账号、用户管理账号详情共用。 |
| 开关 | `src/components/Switch.tsx` | 受控选中、禁用、忙碌；设置、授权、通知、技能。确认及提交由业务提供 |
| 分页 | `LedgerPagination.tsx` | 总数、页数与翻页；AI 运行监控、AI成果共享 |
| 表单操作栏 | `WorkbenchLayout.tsx` → `FormFooter` | 左侧状态，右侧操作，主操作最后；AI成果共享、团队工作 |
| AI成果共享 | 入口 `src/workbenches/AiresultsWorkbench.tsx`；数据 `airesultsData.ts`；页面 `airesultsOverview.tsx`（概览）、`airesultsCases.tsx`（案例库、成果详情）、`airesultsSubmit.tsx`（我的提报、申报表）、`airesultsManage.tsx`（提报管理）；共用件 `airesultsCommon.tsx`，样式 `airesults.css` | 四个页面各自按需加载，提报链接 `/?go=ai-results-submit` 只下载申报表一页。页面只从 `airesultsData` 读写，写入后重读整份数据；权限、期次阶段和附件检查都在 `api/airesults.py`。复用 Drawer、WorkbenchOptionMenu、SegmentedControl、LedgerPagination、FormFooter、DiscardChangesDialog、EmptyState 和聊天的图片预览。业务说明见 [AI成果共享](business/AI成果共享.md)；浏览器回归 `scripts/check-airesults.mjs` |
| 看板容器 | `WorkbenchLayout.tsx` → `DashboardPanel` | 标题、内容及尺寸由业务组合；共用 `dashboardPanel` 样式，不统一业务布局 |
| 页面状态 | `WorkbenchLayout.tsx` → `PageState`、`WorkbenchLoading` | 错误与重试分开，不把失败当空数据 |
| 空集合／筛选无结果 | `WorkbenchLayout.tsx` → `EmptyState`；`WorkbenchSurface.module.css` | 三种：默认大号（页面主区、卡片主体，40px 线条图标、标题 label-md 深色、说明 body-sm、最多一个操作，最小高 `--empty-min-h` 180）；`compact` 小号（表格空数据、次要卡片，24px 图标、一句话，最小高 `--empty-min-h-sm` 120），两者都在区块里居中；`inline` 行内（下拉、搜索结果的「无结果」，靠左、无图标）。筛选导致的空结果配「清除筛选」次按钮。 |
| 审计日志 | `src/settings/Audit.tsx` | 分类、人员、时间、需留意和翻页都由 `/api/admin/audit-events` 处理；文案在 `auditLabels.json`，日志只存编号，成果、期次、任务和项目名读取时现查 |

## 操作与展示

- 走势图坐标轴统一 11px（设计系统最小字号 `caption`），颜色从共用图表主题取 token；横纵轴显式设置，避免回退到正文默认字号。
- 标题区放业务动作；工具栏左侧搜索／筛选，右侧显示设置。筛选、显示等操作菜单保留前置图标，不加尾箭头；负责人、部门等单选菜单保留尾箭头。勾选框使用深色选中态；批量选择按业务需要接入。
- 输入紧凑，单位紧邻；只读显示文字，锁定输入置灰。零不等于缺失；金额、百分比及原始精度遵循各自计算规则。
- 确认左取消右确认，危险操作红色。开关展示实际生效状态；授权确认失败时不提前变更。
- 所有关闭方式使用同一检查；忙碌期间不可离开。退出中正文不可交互，卸载后焦点返回原入口。
- 成功绿、待处理橙、失败红、中性灰；权限来源继续区分管理／额外／未授权。避免重复成功提示。
- 工作台列表、模块代码与首次业务读取共用 `WorkbenchLoading`，旋转图标配合业务名称；图表和详情通过 `local` 复用内容区样式，减少动态效果时保留静态提示。
- 后台刷新保留已有内容；首次加载、空结果和失败分别展示。列表刷新不加整表、重排行或数字动画。
- 加载反馈在内容区只显示一处；详情标题不使用“正在读取”。读取失败后停止加载提示并保留重试。刷新保留已读内容，但失权响应立即清空。

## 动效

统一参数在 `src/styles.css` 根变量。按下 90ms（`--motion-press-in`）、松开回弹 200ms（`--motion-press-out` + `--ease-press-release`）、颜色过渡 110ms（`--motion-micro`）、浮层进场 220ms（`--motion-surface` + `--ease-spring-snappy`，对话框用 `--ease-dialog`）、退场 120ms（`--motion-exit` / `--motion-dismiss`）、滑块位移 340ms（`--motion-spring`）。既有的 `--motion-press` 120ms、`--motion-fast` 160ms、`--motion-enter` 190ms、`--motion-drawer` 180ms 保留给原消费者，抽屉曲线仍用 `--ease-drawer`。完整表与按压比例见 `design-system/DESIGN_SYSTEM.md`「动效」。

`useExitTransition` 负责退出期限、重复关闭保护及卸载清理；业务请求立即执行，不由动画完成事件判断成功。折叠保留高度过渡，异步内容经 ResizeObserver 更新，收起内容 inert。系统减少动态效果时关闭非必要过渡和自动排行；不恢复数字滚动。

## 验证与依赖边界

自动依赖约定与精确兼容清单见 [frontend-boundaries.json](../scripts/frontend-boundaries.json)，原因、维护角色和移除条件统一在清单维护。`SettingsDialog`、`FeedbackDialog` 是业务组合界面，目录位置不代表纯控件；其他公共控件不能直接或经本地模块引用业务内部实现（含类型），请求由业务层提供。

局部修改检查受影响的实际消费者；共享组件或全局样式修改覆盖所有受影响页面，按引用定位使用点，测试范围见[关键回归地图](agents/workbench-regression.md)。新增工作台见[工作台接入](agents/workbench-integration.md)。

项目图标显示入口为 `ProjectMark.tsx`：既有8种lucide图标及6色显示，无请求或权限计算；真实消费者为 Sidebar、Composer、ProjectDrawer。外观保存和未知回执保留由 ProjectDrawer 业务层负责。

侧栏项目名称与项目下会话使用相同字号，并对齐文字左缘；最近筛选的全部／聊天／工作使用等高菜单行，不沿用人员菜单首项额外留白。筛选、项目归属与模式判定留在业务层，共用菜单只提供选择与键盘操作。

ProjectDrawer 按现有原生details模式统一名称、图标搜索、颜色／图标单选和保存，图标悬停／键盘聚焦显示小笔；保存状态在项目标题右侧保留title／可访问文本和绿／黄区分。颜色及图标的原生单选框覆盖整个可见选项，保持键盘单选和焦点反馈，避免模态框中1px焦点目标导致内嵌浏览器崩溃。下方直接列会话／任务，使用两行标题、独立任务状态及整行悬停反馈；不再消费SegmentedControl／FormFooter。SegmentedControl 现有聊天及知识页面的两项消费者继续共用等宽grid与白色指示底。

聊天业务Hook保留接受正文并按当前会话读取；运行回调携带真实run，仅任务运行刷新任务。任务请求取消／代次和失权由useChatWorkspace管理，公共Composer／菜单不持有请求。正常对话完成状态仅保留可访问文本，运行／停止及失败恢复仍由ConversationScreen受控展示。

聊天模块私有 `src/chat/MessageBody.tsx` 负责 Markdown／GFM 呈现与原文复制，`src/chat/RunActivity.tsx` 负责真实运行详情按需读取及顺序化进度／工具展开；请求、错误、身份和终态缓存留在聊天模块。`ConversationScreen` 的消息定位复用原生按钮／滚动和details，不新增公共业务请求控件。实际消费者为聊天／工作正文与历史处理记录，验证表格局部横滚、53输入定位、终态保留和撤权。

背景信息窗口复用原生details：桌面悬停／移开显示与隐藏，键盘展开键／Escape及触屏点开可用，三行居中以K显示数量；不显示剩余比例和阈值行，历史context_usage保留原值；背景信息窗口由ConversationScreen读取真实运行DTO，复用原生details和Composer的contextInfo展示槽，仅工作模式显示；Composer不计算用量或发起压缩。工作模式收到原生整理事件时，RunActivity复用重试分隔线布局，居中显示灰色文档图标及「正在精简上下文」，没有按钮；停止状态优先，整理结束恢复普通处理记录。失败重试复用workspace.accept及原提交凭据规则，居中按钮和两侧细线由CSS排版，不新增接口。执行Hook按会话、输入和刷新代次确认状态；自动启动期间隐藏旧处理提示及待执行消息选择，真实未启动输入仍可选择并恢复执行。

任务简短名称复用taskPresentation.ts的taskTitle；ConversationScreen、TaskBoardScreen、ProjectDrawer、ContextSidebar及全局搜索使用同一显示规则，完整目标在详情保留。Sidebar三点菜单复用WorkbenchOptionMenu，可选icon不改变原无图标消费者；重命名及归档恢复复用Drawer／useUnsavedChanges。

任务面板的状态列／任务卡片复用适配后的src/tasks/BoardColumn.tsx，匹配逻辑在src/tasks/taskFilters.ts；来源与许可证见third_party/dashi-taskboard。Sidebar置顶组和行内图钉共用原会话业务保存入口；桌面悬停淡入、键盘与触屏可用。

状态列复用原生overflow、共享渐隐滚动条和可聚焦region；五卡高度上限在视口较矮时收紧，不截断任务集合。任务卡片阶段动作由BoardColumn进入既有TaskDetails或会话回调，单个选中任务维护执行连接，未给每张卡片增加轮询。

人工验收沿用TaskDetails、tool-action与共享busy出口；任务卡片的查看并验收只展开结果，侧栏明确确认后POST严格revision和最新run_id。TaskRun凭据、Task.review／completed由业务保存，公共侧栏不写状态；状态列按可用宽度排为五／三／二／一列，每列继续复用五卡高度上限。

ConversationUpdate公共类型由src/types.ts提供，src/api.ts兼容再导出；Sidebar不依赖业务API实现。TaskBoardScreen选择任务／运行都通过App的统一退出回调，验收busy不可卸载详情或归档来源，单任务默认选择由App统一提供给面板及侧栏；执行Hook向业务调用方传原始401／403／404。归档过滤的实际消费者包含Sidebar、ProjectDrawer及全局搜索。

ProjectDrawer 底部移除操作复用 admin-form-actions、DiscardChangesDialog 和项目 PATCH 保存／未知回执核对；日常项目消费者过滤 removed，历史来源消费者保留完整项目索引。

「我的账号」在 `src/settings/MyAccount.tsx`：资料、换头像、用量、能用什么、修改密码和退出，用同一套窗口逐级打开。用量由它读取，换时间时先留着上一份结果，读不到时说明并可重试。

TaskBoardScreen在原选择区提示读取，计数在页头、清除在固定工具栏；ConversationScreen 同步过滤当前来源，预览重读保留正文并继续逐次鉴权。WorkbenchMenus选择关闭归还焦点使用preventScroll。

运行任务选择复用 WorkbenchOptionMenu 的 side/right 原生顶层弹层和视口避让，公共表面样式支持固定定位，避免 app-main 裁切。工作台目录未首次确认前保持 loading，不将尚未读取视为空集合。

团队工作的多选筛选复用 WorkbenchOptionMenu 的 `keepOpenOnContentChange`，勾选、取消勾选和切换筛选类别时保持弹层打开，并在内容变化后重新定位。点击弹层外部或按 Escape 仍可关闭。

团队工作的「工作安排」复用 `WorkbenchOptionMenu` 的筛选和月份菜单、`SearchField`、`SegmentedControl` 的视图切换、`UserAvatar` 的负责人头像、`DiscardChangesDialog` 的删除确认、`WorkbenchLoading`／`PageState` 的首次读取与失败重试、`EmptyState` 的空列与筛选无结果（配「清除筛选」）、`Toaster` 的操作反馈和撤销、`useUnsavedChanges` 的详情退出确认及 `useFadingScrollbars` 的列内滚动反馈。「新建任务」用 `HeaderCreate` 放在页面标题栏右侧。状态用圆点（已完成为对勾），待跟进和待验收共用橙点；卡片只显示一枚胶囊，待跟进原因优先于「紧急」；负责人不是自己时才显示头像。待验收卡片悬停或键盘聚焦时，头像位置换成「退回」「通过」。详情表单的必填项标红色星号，校验错误显示在对应字段下方。任务记录、手动顺序及撤销逻辑留在团队工作业务组件内。

看板拖动用 `BoardDrag`：`useDragCard` 生成跟手的等大卡片，`DragSlot` 在原位置留灰块，`dropColumnClass` 给能放的列加虚线框、对准后变黄，`DropHint` 在列头下显示提示、对准后换成一张卡片高的空位，`DragCardLabel` 在手里的卡片顶部写「松开…」。落点计算和保存由使用方负责；起拖当帧不能改原卡片布局，否则浏览器会取消拖动。

管理员日志的“显示”菜单打开时调用 WorkbenchMenus 的 positionWorkbenchDisplayMenu，按视口及最近滚动容器的上下空间避让。标题和底部浏览设置固定，字段列表在可用高度内独立滚动，重开回到列表顶部，滚动不传递给页面；只有极小空间容不下固定控件时保留整层滚动兜底。

## 文件与成果

`src/chat/WorkspaceFiles.tsx` 维护批次、版本选择与下载，`FileLibrary.tsx`维护原件／成果分类与用途；App／Sidebar负责入口，ConversationScreen持有会话草稿。Composer只提供展示槽，公共菜单／Drawer不承担权限、请求或文件写入。当前限制、退出和界面从 [H06 文件与成果](business/项目AI工作区-H06文件与成果.md)及[surface](../.impeccable/surfaces/project-ai-workspace.md#文件与成果)进入。

上传和项目选择菜单复用WorkbenchOptionMenu的可选anchorSelector；业务提供完整输入区选择器，公共层处理对齐与避让。模式标签复用项目标签尺寸；ExecutionQuestion表单替换输入区，RunActivity／MessageBody复用持久进度和安全Markdown渲染，原始推理不显示。手机工具行44px，命令换行和局部滚动。

AboutSystem按需读取Changelog，保留完整日期／正文、固定列表外框与失败刷新恢复。

工作台返回入口：TopBar 的 leading 槽复用 icon-button，进入工作台后显示标题左侧的返回箭头（返回应用页）；调用 App 既有退出确认，侧栏一级工作台入口保持名称和图标。

### 全局搜索

`src/App.tsx` 的 GlobalSearchDialog 负责弹窗及结果列表，`src/chat/searchRecords.ts` 远程只查资料库文件，工作台数据不进入搜索；按当前可见范围请求、取消过时查询，失败可重新搜索，文件结果带精确版本用于新聊天。摘要允许窄屏换行；每类结果最多 5 项。结果区高度用 Interaction 的 useMeasuredContent 测量后平滑调整，顶部固定，超出视口后区内滚动。

第二大脑 `src/screens/KnowledgeScreen.tsx` 读 `/api/second-brain`：列表、详情和图谱在 `src/brain/`；接口没启用时显示「还没启用」，不放示例。

工作台问答入口使用 `src/chat/WorkbenchChat.tsx`，仅负责浮窗头部、模式选择、欢迎内容与外观；App 将同一个 `ConversationScreen` 在浮窗、收起和完整会话间切换，复用 Composer、useMessageDraft、useChatWorkspace 与执行、权限检查。默认聊天，任务模块可用时提供工作模式；提交后沿用原会话模式锁定。页面上下文在提交时随草稿快照固定，正文长度为服务端上限预留上下文长度。收起不清空草稿和消息；完整会话沿用原聊天布局。

工作台消息展示使用 `src/chat/messagePresentation.ts`：只在用户消息正文、消息定位、待执行选择及会话管理预览中去掉系统工作台前缀；存储、提交、执行、重试与模型上下文保持原文，助手/工具消息不处理。历史消息兼容现有前缀，无数据迁移；会话管理的预览复制沿用展示正文。

侧栏：意见反馈在侧栏底部账号旁。顶部搜索 `.sidebar-search` 平时只有图标，悬停或键盘聚焦时展开成「图标＋搜索」；点击时用 View Transition 原地放大成 GlobalSearchDialog，打开期间按钮隐藏；关闭时先缩回成展开的按钮，停 120ms 后再收成图标；不支持、减少动态效果或手机侧栏时直接切换。

意见反馈窗口：列表行为「类型图标＋标题/提交人·时间＋状态胶囊（`ui-status-badge` 语义色）」，没看过的单独成组（见「有新回复」提醒），只有一页时不显示翻页；「新建反馈」常驻标题栏，回答反馈分类下置灰。分类与类型、处理状态都用 `SegmentedControl`，不再用原生 select。详情以 `feedback-card` 分块：标题取反馈第一行，键值信息用 `feedback-facts`；管理员处理区固定在窗口底部。复测回答与原回答一样走 `MessageBody`。提交、保存、关联成功走 `toast`，错误在内容顶部。

任务面板提醒：侧栏「任务面板」右侧的数字由 `src/tasks/taskFilters.ts` 的 `taskReminder` 计算，只算本人待补充信息、计划待确认、失败、受阻和待验收的任务，自己停止的不算；处理完才减少。用统一的 `NewsBadge.tsx` 角标，悬停显示明细；手机在「打开导航」按钮上显示小点。有任务在后台运行时 `useChatWorkspace` 每 5 秒静默更新任务。

「有新回复」提醒：全系统一套角标，新工作台沿用。`src/components/NewsBadge.tsx` 的 `NewsBadge` 一直显示数字（20px，`size="lg"` 24px，`ring` 加 2px 外圈）；`NewsDot` 用在侧栏，平时 6px 点，在名字后 8px 处垂直居中，所在按钮悬停或键盘聚焦约 100ms 后放大成数字，`corner` 压在图标右上角，没有悬停的设备直接显示数字，减少动态效果时直接切换；读屏说明写在按钮的 `aria-description`。列表分组用 `NewsGroup.tsx`：`NewsHead` 标题条、`NewsLine` 行里多出的一行、`NewsTag`「N 人新回复」。数据只从 `src/workbenchNews.ts` 取（每 30 秒和回到页面时更新），新工作台在 `pageNewsOf` 加一行即可接到侧栏；`markSeen` 只清自己的，`useStay` 让看过的在停留期间先留着。使用处：侧栏、手机菜单、成果评审、提报管理的待跟进、意见反馈。页面已经显示某类数字时用 `workbenchNews.ts` 的 `useShown` 登记，侧栏就不重复出点。

会话内验收：工作模式下，本人「待验收」任务的最新一次运行回复（计划写好还没执行时不显示），在操作行「新建工作」位置显示「验收此结果」（同 `reply-new-work` 样式），调用与任务面板相同的 `acceptTask`；验收后显示成功色「已验收」，失败时重读任务并以 toast 提示。「查看来源」胶囊改为 AnswerEvidence 默认样式，计数胶囊用 `surface-container-high`。

「问 AI」与首页：工作台「问 AI」弹窗保持底部居中；标题固定「问 AI」，欢迎语下用 `ui-meta-tag` 列出 AI 可读数据，推荐问题竖排，最近会话直接列最新 3 条，输入框提示按工作台（`workbenchPlaceholder`），浮窗模型选择只显示推理强度，「打开完整会话」只在最大化后出现。推荐问题与可读数据集中在 `WorkbenchChat.tsx` 的 `WELCOME`。主页输入框下 `HomePrompts` 固定三条建议，一条一行：左边 `SuggestIcon` 彩色小图标（颜色只区分事情种类），电脑悬停时右边出现「换一条」，手机右边一直有换一条的图标；换的只是这一条，按顺序取没露面的，不重复。按可用数据源与 MCP 出题。建议单独下载（`HomeStart.tsx` 里先占好位置），不占首屏体积。标题 `HomeGreeting` 按时间打招呼（早上好、中午好、下午好、晚上好），电脑一行、手机两行；工作模式选了项目时说出项目名。点选后以提示词胶囊（`InlineSkillRef.prompt`）放进输入框，正文只占短标题，悬停出「展开编辑」「删除」，发送时换成完整提示词。附件也是正文里的内嵌胶囊（`InlineSkillRef.file`）：在输入框用「上传文件」选好，或把文件拖到聊天界面松开（提示「松开即可添加到对话」），文件插在光标处并立即上传，胶囊上显示等待上传、上传中、上传失败或版本号；悬停出「预览」「重新上传」（仅失败时）「移除」，退格删掉胶囊等于移除文件，发送时正文去掉文件名，文件随 file_ids 发送。上传窗口只留在资料库。AI 可读 AI成果共享公开数据（`api/airesults_reads.py`：已公布案例、概况排行、本人提报，统一按提报人视角，不含分数、名次、评语）。
