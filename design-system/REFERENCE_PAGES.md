# 参考页面

`reference/` 里是已按本设计系统改好的页面（浅色 + 深色），是 **UI 升级的标准答案**：规范没写到的细节（结构、间距、层次），以这些页面为准。它们是 Tailwind 写的，翻译成本项目写法见 [IMPLEMENTATION.md](IMPLEMENTATION.md)；**只借外观，不照搬结构里的业务内容、文案和交互**，本项目的行为以 `docs/components.md` 为准。

浏览器直接打开即可（需联网加载 Tailwind CDN），地址后加 `?theme=dark` 看深色。

## 用作参考（照着升级）

| 文件 | 参考页标题 | 对应本项目界面 | 重点看 |
| --- | --- | --- | --- |
| `reference/1.html` | 任务面板 · 状态看板 | `src/screens/TaskBoardScreen.tsx`、`src/tasks/*`，以及共用的 `Sidebar.tsx`、`TopBar.tsx`、`.screen-header` | 侧边栏、顶栏、看板列、任务卡、分段控件、筛选器 |
| `reference/2.html` | 周度交接清单 · 工作会话 | `src/screens/ConversationScreen.tsx`（工作模式）、`src/chat/RunActivity.tsx`、`Composer.tsx` | 工作会话布局、执行过程 |
| `reference/3.html` | 资料空间 · 文件与预览 | `src/chat/FileLibrary.tsx`、`src/chat/WorkspaceFiles.tsx`、`FileIcons.tsx` | 文件卡片网格、文件图标 |
| `reference/4.html` | 产品成本计算 · 研发看板 | `src/workbenches/Research*.tsx`、`ResearchWorkbench.module.css` | 趋势图、排行榜、待处理事项 |
| `reference/5.html` | 系统设置 · 人员与分项授权 | `SettingsDialog.tsx`、`ActivationGrants.tsx`、`OrganizationControls.tsx`、`Switch.tsx` | 用户管理、权限开关 |
| `reference/6.html` | 账号登录 | `src/screens/LoginScreen.tsx`、`styles.css` 的 `.login-*` | 登录卡（`radius-xl`、`control-lg` 40px） |
| `reference/11.html` | 原料价格管理 · 采购工作台 | `src/workbenches/Procurement*.tsx`、`WorkbenchSurface.module.css` | 提醒条、数据表格、状态胶囊 |
| `reference/14.html` | 本周收货情况 · 聊天问答 | `ConversationScreen.tsx`（聊天模式）、`MessageBody.tsx`、`AnswerEvidence.tsx` | 聊天回合、回答中的数据表格 |
| `reference/15.html` | 测算工具 · 销售工作台 | `src/workbenches/SalesCalculator*.tsx`、`SalesWorkbench.tsx` | 多面板、输入密集的表单 |
| `reference/ai.html` | 采购看板 · 问 AI | 采购看板 + `src/chat/WorkbenchChat.tsx` | 「问 AI」虹彩球按钮、AI 弹窗与输入框 |
| `reference/mcp.html` | 插件与 MCP | `src/chat/Skills.tsx`、`src/chat/McpConnections.tsx` | 插件、技能、MCP 连接列表 |

文件路径是摸底时的起点，以实际引用为准（先 `rg` 确认）。

**没有对应参考页的界面**（自动化、知识库、AI 运行记录、个人资料、帮助、反馈、管理员 AI 配置、个性化等）：不重新排版，只在共用组件和 token 换上之后跟着变；自身 CSS 里写死的颜色、字号、圆角按 token 收齐即可。

## 品牌资料（只看，不当作界面模板）

产品名「AI小组」和黑金晶体标志按这两页落地（替换现有名称和标志，范围见 IMPLEMENTATION.md 第 9 节）。

| 文件 | 内容 |
| --- | --- |
| `reference/12.html` | 品牌视觉延展：黑金晶体标志在各场景的用法 |
| `reference/logo.html` | 标志规范：尺寸、安全区、导航与登录中的用法 |

## 不在本次范围

会议与待办相关的 5 个页面（会议记录、项目概览·会议助手、交付清单与联调进度会、待办分析、项目待办）还没定稿，没有放进 `reference/`。本项目目前也没有这类界面：**不要新建**会议或待办界面，也不要为它们预留样式。
