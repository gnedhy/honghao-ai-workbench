<p align="center">
  <img src="docs/assets/readme/banner.webp" width="100%" alt="AI小组，企业智能运营工作台">
</p>

<p align="center">
  <a href="#能做什么">能做什么</a> ·
  <a href="#开始使用">开始使用</a> ·
  <a href="#版本">版本</a> ·
  <a href="docs/本地开发.md">本地开发</a> ·
  <a href="docs/README.md">文档</a>
</p>

AI小组是公司内部使用的 AI 工作台。员工从企业微信进入，提问、交办任务、查资料，也可以提报自己的 AI 做法，评审后进入案例库供大家借鉴。每个人能看到的功能和数据，以管理员给账号的授权为准。

## 能做什么

<table>
  <tr>
    <td width="50%" valign="top"><img src="docs/assets/readme/icon-chat.svg" width="36" alt=""><br><strong>聊天</strong><br>问问题、读文件、联网查资料。数据类回答配图表，标明来源，可以接着问。</td>
    <td width="50%" valign="top"><img src="docs/assets/readme/icon-work.svg" width="36" alt=""><br><strong>工作与任务面板</strong><br>交办一件事，AI 分步完成，做出 Word、PDF、PPT。进度和待验收的任务在面板里看。</td>
  </tr>
  <tr>
    <td valign="top"><img src="docs/assets/readme/icon-cases.svg" width="36" alt=""><br><strong>AI 成果案例库</strong><br>按期提报 AI 成果，按类型、部门查往期案例，看清原来怎么做、现在怎么做。</td>
    <td valign="top"><img src="docs/assets/readme/icon-review.svg" width="36" alt=""><br><strong>成果评审</strong><br>AI 先初审，给出分数、依据和要核实的事，再由评审人审核、定奖和公布。</td>
  </tr>
  <tr>
    <td valign="top"><img src="docs/assets/readme/icon-library.svg" width="36" alt=""><br><strong>资料库</strong><br>文件、成果、知识放在一处，可以预览、下载，也能在对话里引用。</td>
    <td valign="top"><img src="docs/assets/readme/icon-plugin.svg" width="36" alt=""><br><strong>插件</strong><br>把常用做法存成技能，重复使用；通过 MCP 连接 CRM、MES，查询已授权的业务数据。</td>
  </tr>
</table>

### 问一句，得到能直接用的回答

回答先给结论，再配指标、走势和构成。带图表的回答可以一键转成图片，发给同事。

<img src="docs/assets/readme/chat.webp" width="100%" alt="聊天页面：根据问卷分析培训满意度，回答包含结论、指标和走势图">

### 把事情交出去，在面板里验收

任务按待执行、处理中、待跟进、待验收、已完成排列。做好的文件可以直接打开核对，不满意就继续提要求。

<img src="docs/assets/readme/tasks.webp" width="100%" alt="任务面板：五列看板，显示各项任务的状态、所属项目和日期">

### 好用的做法，大家都能查到

案例库按技能、自动化、应用、知识库、智能体分类。每张卡片写明原来和现在的做法，点开可以看步骤和适用场景。

<img src="docs/assets/readme/cases.webp" width="100%" alt="AI成果共享案例库：按期次和类型浏览成果卡片">

### AI 初审，人来定

评审人逐项对照 AI 的分数和依据，可以改分、补充核实到的情况。最终结果由人确定，再公布名单。

<img src="docs/assets/readme/review.webp" width="100%" alt="成果评审页面：AI 初审与评审人的分数、依据并排对比">

### 手机上也能用

页面适配手机和平板，在企业微信里打开就能提问、看任务、查案例。

<p align="center"><img src="docs/assets/readme/mobile.webp" width="620" alt="手机上的聊天回答和案例库"></p>

<sub>截图里的姓名、部门、数字和案例都是虚构的示例。</sub>

## 开始使用

- **员工**　在企业微信工作台打开 AI小组，免登录进入。左侧是已开通的功能，没开通的列在「未授权模块」。
- **管理员**　从头像进入「系统设置」，管理功能模块、员工授权、模型接入和预算提醒。

## 版本

<!-- 每上一个新版本：发 GitHub Release（标签 v 加版本号，写真实上线日期），在下表顶部加一行，并核对上面的功能和截图。 -->

| 版本 | 上线日期 | 主要内容 |
| --- | --- | --- |
| [1.0.9](https://github.com/gnedhy/honghao-ai-workbench/releases/tag/v1.0.9) | 2026‑12‑25 | 系统设置换新版面，授权前先确认，有新回复会提醒 |
| [1.0.8](https://github.com/gnedhy/honghao-ai-workbench/releases/tag/v1.0.8) | 2026‑12‑24 | AI成果共享可以在系统里评审，图表回复可以转成图片发出去 |
| [1.0.7](https://github.com/gnedhy/honghao-ai-workbench/releases/tag/v1.0.7) | 2026‑12‑23 | 查指定时间段、部门的销售业绩，文字回答也能接着问 |
| [1.0.6](https://github.com/gnedhy/honghao-ai-workbench/releases/tag/v1.0.6) | 2026‑12‑22 | AI 显示思考过程，自己判断要不要联网，图表种类更多 |
| [1.0.5](https://github.com/gnedhy/honghao-ai-workbench/releases/tag/v1.0.5) | 2026‑12‑21 | 回复可以重新生成、从中间新开会话，侧栏、项目和通知改版 |
| [1.0.4](https://github.com/gnedhy/honghao-ai-workbench/releases/tag/v1.0.4) | 2026‑12‑20 | CRM、MES 查数更快，统一按企业微信通讯录认人 |
| [1.0.3](https://github.com/gnedhy/honghao-ai-workbench/releases/tag/v1.0.3) | 2026‑12‑19 | 回答可以用图表、表格和卡片展示数据，弱网下打开更快 |
| [1.0.2](https://github.com/gnedhy/honghao-ai-workbench/releases/tag/v1.0.2) | 2026‑12‑18 | 资料库分为文件、成果、知识，新增 100 个预设头像 |
| [1.0.1](https://github.com/gnedhy/honghao-ai-workbench/releases/tag/v1.0.1) | 2026‑12‑17 | 各页面适配手机和平板，包括企业微信内置浏览器 |
| [1.0.0](https://github.com/gnedhy/honghao-ai-workbench/releases/tag/v1.0.0) | 2026‑12‑16 | 新名字、新界面，问 AI 可以查公司数据 |

[最新 Release](https://github.com/gnedhy/honghao-ai-workbench/releases/latest) · [全部 Release](https://github.com/gnedhy/honghao-ai-workbench/releases) · [部署记录](docs/releases/) · 日常更新在系统内「关于系统 → 更新日志」查看

## 开发与文档

前端使用 React、TypeScript 和 Vite，后端使用 FastAPI 和 PostgreSQL。

| 想做什么 | 看这里 |
| --- | --- |
| 在本机安装、启动、跑检查 | [本地开发](docs/本地开发.md) |
| 部署、备份、恢复和巡检 | [运行与维护](docs/运行与维护.md) · [生产巡检](docs/agents/operations-monitoring.md) |
| 了解业务范围和术语 | [产品范围](PRODUCT.md) · [领域约定](docs/agents/domain.md) |
| 改界面 | [设计规范](design-system/DESIGN_SYSTEM.md) · [组件索引](docs/components.md) |
| 参与开发 | [项目规则](AGENTS.md) · [协作指引](docs/agents/skill-workflow.md) · [持续质量保障](docs/agents/continuous-quality.md) |
| 查以前的资料 | [文档导航](docs/README.md) · [历史索引](docs/history/README.md) |
