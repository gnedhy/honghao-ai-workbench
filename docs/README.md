# 文档导航

接手开发先看[项目 README](../README.md)、[当前交接](当前交接.md)和[开发协作指引](agents/skill-workflow.md)，其余按任务查。文档只写现行规则；过程和旧版本查 git 历史与 GitHub Release。

## 常用入口

| 用途 | 入口 |
| --- | --- |
| 现在有什么在用 | [当前交接](当前交接.md) |
| 本机安装、启动和跑检查 | [本地开发](本地开发.md) |
| 启动、发布、备份与恢复 | [运行与维护](运行与维护.md) |
| 公共组件、控件与动效 | [组件索引](components.md)、[设计系统](../design-system/README.md)、[设计判断](../design-system/DESIGN_JUDGEMENT.md) |
| 产品范围与术语 | [产品范围](../PRODUCT.md)、[领域模型](../CONTEXT.md) |
| 开发方法与任务跟踪 | [协作指引](agents/skill-workflow.md)、[任务跟踪](agents/issue-tracker.md)、[领域约定](agents/domain.md) |
| 接入新工作台 | [工作台接入](agents/workbench-integration.md) |
| 改了什么该跑哪些测试 | [关键回归地图](agents/workbench-regression.md) |
| CI 与回归资产 | [持续质量保障](agents/continuous-quality.md)、[PR 检查](agents/pr-checks.md) |
| 性能预算 | [性能预算](agents/performance-budget.md) |
| 架构决策 | [ADR 目录](adr/) |
| 数据安全与模块启用 | [模块启用审查清单](security/模块启用审查清单.md)、[依赖审查台账](security/依赖审查台账.md) |

## 业务说明

**工作台**

- [AI成果共享](business/AI成果共享.md)：提报、评审、公布和案例库
- [团队工作](business/团队工作.md)：任务、项目进度和每周总结
- [已停用工作台的产品范围](business/已停用工作台-产品范围.md)：采购、研发、销售，只供查阅旧口径

**账号与设置**

- [用户管理与企业微信](business/用户管理与企业微信.md)：账号来源、登录、通讯录同步
- [管理员 AI 配置](business/管理员AI配置.md)：模型、预算和排队
- [预设头像来源](business/预设头像来源.md)

**聊天、工作与资料**

- [H03 数据与权限](business/项目AI工作区-H03数据与权限.md)：所有者、任务、幂等与版本冲突
- [H04 运行接入](business/项目AI工作区-H04运行接入.md)：Codex 内核、运行事件、停止与恢复
- [H05 项目与任务界面](business/项目AI工作区-H05项目与任务界面.md)：聊天、工作、任务面板和归档
- [H06 文件与成果](business/项目AI工作区-H06文件与成果.md)：上传、预览、成果版本
- [H07 个性化](business/项目AI工作区-H07个性化.md)：个人指令与记忆
- [H07 技能](business/项目AI工作区-H07技能.md)：内置技能、个人与项目技能
- [H08 业务只读查询](business/项目AI工作区-H08业务只读查询.md)：聊天和工作里查业务数据
- [多会话与协作](business/Harness多会话与协作.md)：并行运行与文字子任务
- [授权问数与分析](business/工作台授权问数与分析.md)：数据来源与回答要求
- [业务评测与回答依据](business/业务评测与回答依据.md)：来源展示、反馈和复测
- [MCP 原生工具配置](mcp-native-tools-config.md)：开放哪些 CRM、MES 工具

H03—H08 是项目 AI 工作区当时的分期编号，现在只作文件名，文中写的是现行规则。
