# AGENTS.md

## 当前产品范围

优先实现职能工作台，当前采购、研发五部与销售工作台已上线；其他模块后续再评估，不主动扩建或删除。参见 `docs/adr/0008-工作台优先与候选验收边界.md`及后续已确认的销售范围；运行状态以 `README.md` 和实际数据目录、服务为准，不能用端口判断正式环境。

## 协作方式

所有协作者遵守本仓库的业务、设计、数据、验证与授权约定；开发工具和流程可自行选择，Skill 不构成安装前置。入门步骤及等效开发流程见 [开发协作指引](docs/agents/skill-workflow.md)。

## 按任务读取

| 任务 | 入口 |
| --- | --- |
| 接续开发、核对现役状态 | [README](README.md)、[当前交接](docs/当前交接.md) |
| 业务规则、权限、成本逻辑 | [领域约定](docs/agents/domain.md)、CONTEXT 对应章节及相关 ADR |
| 界面、控件、动效 | [设计系统](design-system/README.md)、[组件索引](docs/components.md)、[设计约定](DESIGN.md)、对应 `.impeccable/surfaces/` 文档 |
| 启动、迁移、发布、恢复 | [运行与维护](docs/运行与维护.md)及当前交接指向的发布记录 |
| Issue 处理、任务发布 | [任务跟踪](docs/agents/issue-tracker.md)、[分流标签](docs/agents/triage-labels.md) |
| 跨阶段开发、Skill 选择与交接 | [开发协作与可选 Skill](docs/agents/skill-workflow.md) |

历史 ADR、发布记录及 surface 中的端口、构建号、验收数字和一次性授权只代表当次状态。长期业务与设计约定继续有效，已被后续明确决策替代的部分以新决策为准。

## 界面设计规范

视觉以 [design-system/](design-system/README.md) 为准（2026-12 起，替代原来的灰黑配色与系统字体）：颜色、字体、字号、间距、圆角、阴影、图标尺寸只用其中的 token，写法见 `design-system/IMPLEMENTATION.md`，规范没写到的外观细节照 `design-system/reference/` 的参考页面。组件入口、交互行为、动效时长和无障碍仍以 [组件索引](docs/components.md) 为准；两边冲突时停下来问，不要自行取舍。

- 不写死颜色（十六进制、数值 `rgb()`、命名色），只用 `rgb(var(--c-*))`；不存在 `tertiary`。新 token 先写进 `design-system/` 规范并经用户确认，再改 `tokens.json` 重新生成。颜色按 `DESIGN_SYSTEM.md`「颜色」的六类分工：琥珀 `primary` 只给主按钮、提醒卡、进度与白底图表主序列；导航选中、悬停和控件状态用墨色；状态色、`info`、`ai`、`chart-*` 各管各的；品牌金只在深色荣誉表面。白底上的品牌色文字用 `on-primary-tint`。
- 文字只用 `font: var(--type-*)`，不写 px 字号；表格、行内及元数据中的数字、日期、ID 用 `--type-mono-sm` + `tabular-nums`。指标卡数值、价格卡金额、测算结果及编辑中的价格从 `--type-headline-md` 起，主结果用 `--type-headline-lg` 或 `--type-display-md`，均加 `tabular-nums`。
- 圆角：控件 `--radius-default`（8px），卡片与菜单面板 `--radius-md`（12px），浮层 `--radius-lg`（16px），登录卡 `--radius-xl`。阴影只用 `--shadow-*`。
- 控件高度只有 28/32/40px（40px 仅登录等独立表单）；lucide 图标只用 14/16/18/20，`strokeWidth={1.75}`；间距按 `--space-*` 的 4px 步进。
- 不引入 Tailwind 和 Material Symbols；深色主题在全部界面迁移完成前不开放。
- 产品名统一为「AI小组」（取代「宏昊化工」「宏昊 AI 工作台」），标志用 `design-system/assets/ai-xiaozu-mark.svg`（积木标志）；改名范围与不改的业务名称见 `design-system/IMPLEMENTATION.md` 第 9 节。
- 只改表现层，不改业务逻辑、接口、路由、数据结构和文案含义（产品名除外）；不修改 `design-system/` 内的规范文件，缺口在汇报中列出。会议、待办类界面不在本次范围，不新建。
- 每批改完运行 `node design-system/check-ui.mjs <改动文件>`（应为 0 处，例外按 IMPLEMENTATION.md 第 7 节标注），并照常完成本仓库的构建、前端检查与受影响消费者验证；汇报列出改动文件、对应参考页、自查输出和无法套用规范之处。

## 界面复用

新增界面、调整同类控件或动效前，先查组件索引，复用实现入口并验证受影响的实际消费者。权限、请求、计算及草稿由业务层负责。

## 更新日志

每个 PR 在 `src/components/changelog.json` 当天日期下加一组：`{"pr": 编号, "by": 更新人的账号编号, "title": 概括这次更新, "items": [[小标题, 说明], ...]}`，写给使用者看，只写看得到的变化。只有一条改动时，小标题与 `title` 相同。不写时间，打包时按 git 记录补上 PR 的合并时间，界面按时间从新到旧排列。更新人每条都填，不写在日期上。新日期按系统版本规则递进版本号。条目归到 PR 实际合并的那天；打包要在带完整 git 历史的副本里做，否则合并时间会丢。

## 完成与授权

已确认范围内持续完成实现、隔离运行、受影响范围验证和缺陷修复，达到验收标准后汇报。文档修改只需对应的一致性与引用检查；模块正式启用继续完成现有完整门禁。检查已通过且没有新变化时不重复执行。

正式替换在隔离验收通过后依据当前有效授权执行；同一对象、范围和有效时点内的批准复用，缺少授权时停在可审阅、可恢复的候选结果。业务数据、知识写入、提交、推送及清场不由历史记录或 Skill 名称自动授权。

## 本地验证文件

测试临时目录、浏览器缓存、一次性脚本及验收／故障证据统一放在当前项目或worktree的 `.scratch/` 下，不得在磁盘根目录创建。每轮开始前将 `TEMP`／`TMP`／`TMPDIR` 与 pytest `--basetemp` 指向项目内本轮子目录；遇到长路径问题先缩短项目内目录名，不回退到盘符根目录。结束时保留必要证据和清单，清理确认无用的临时文件；隔离数据库、演示环境与正式服务不随临时文件清理。
