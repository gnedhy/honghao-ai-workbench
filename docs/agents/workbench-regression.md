# 关键回归地图

先看改了什么，再选对应用例；合并门禁以 CI 的 `frontend` 和 `full` 为准。各工作台的完整测试范围在 [workbench-contracts.json](../../scripts/workbench-contracts.json) 的 `apiPatterns` 里。

## 改动与测试

| 改动 | 后端与实库用例（`tests/`） | 浏览器脚本（`scripts/`） |
| --- | --- | --- |
| 会话、消息、运行、停止与恢复 | `test_ai_runtime*`、`test_ai_workspace*`、`test_conversation_delete`、`test_projects_and_conversations`、`test_run_*` | `check-ai-runtime.mjs`、`check-ai-workspace.mjs` |
| 项目、任务面板、逐轮验收、归档 | `test_ai_project_ui*`、`test_tasks`、`test_task_acceptance` | `check-ai-project-ui.mjs` |
| 目标、计划、问答、子任务、压缩 | `test_native_*`、`test_prompt_cache` | `check-workspace-modes.mjs` |
| 文件上传、预览、成果版本 | `test_workspace_files*`、`test_file_delivery` | `check-workspace-files.mjs` |
| 技能 | `test_workspace_skills`、`test_artifact_skills` | 同上 |
| 个性化与记忆 | `test_personalization*`、`test_memory_notes`、`test_past_chats` | `check-app.mjs` |
| 回复图表、看板、图片 | `test_reply_visuals`、`test_reply_panels`、`test_public_images` | `check-ai-project-ui.mjs` |
| 业务查询与 MCP | `test_business_tools`、`test_mcp_*`、`test_answer_evidence`、`test_business_evaluation` | |
| 模型、预算、排队 | `test_ai_control`、`test_ai_queue`、`test_ai_proxy_concurrency` | |
| 登录、账号、授权、通讯录 | `test_auth`、`test_initial_password`、`test_authorization`、`test_access_*`、`test_directory`、`test_wecom_directory`、`test_organization` | `check-app.mjs` |
| 模块启用 | `test_modules`、`test_module_owner_controls`、`test_workbenches`、`test_activation_confirmation` | `check-app.mjs` |
| App 外壳、侧栏、设置、反馈、返回手势 | `test_app_ui`、`test_feedback`、`test_back_step_ui` | `check-app.mjs`、`check-back-step.mjs` |
| AI成果共享 | `test_airesults*` | `check-airesults.mjs` |
| 团队工作 | `test_work_management*` | `check-work-management.mjs` |
| 迁移、备份、恢复 | `test_migrations`、`test_postgres*`、`test_operations_cli`、`tests_postgres/` | |
| 性能 | `test_performance_budget` | `check-performance-browser.mjs` |

`tests/` 在真实的专用 PostgreSQL 中执行，需要浏览器的用例会自己启动上表脚本，不单独运行脚本。`tests_ui/*.test.ts` 是 Node 逻辑检查，用 `npm run test:frontend` 运行，不能证明实际组件、数据库或权限。`npm run test:browser` 是不连后端的模拟浏览器检查。

## 测试环境

- **测试库**　由受保护的环境配置注入 `HONGHAO_TEST_DATABASE_URL`、`HONGHAO_TEST_MIGRATION_URL`，只允许 `127.0.0.1/honghao_test` 的 `honghao_test_app`／`honghao_test_migration`，Windows 设置 `PYTHONUTF8=1`。每个用例重建 public 结构，整个进程持独占锁；库里不能存业务数据，也不拿它启动交互服务。
- **恢复用例**　另注入 `HONGHAO_TEST_CLUSTER_URL`（本机维护库及 `honghao_cluster_admin`），并配置 PostgreSQL 18 原生工具。初始化隔离集群时，建库账号要继承 `honghao_test_migration` 的库所有者权限；CI 由 `scripts/ci/prepare-postgres.py` 配置。
- **原生 Harness**　完整后端门禁会启动与平台版本相同的原生 Harness。首次运行先执行 `npm run test:api:prepare-native`，安装到 `.scratch/test-native`；已有该版本时可将 `HONGHAO_TEST_NATIVE_AGENT_BINARY` 指向它。
- **临时文件**　`TEMP`／`TMP`／`TMPDIR` 和 pytest `--basetemp` 都指向项目内 `.scratch/` 的本轮子目录。

## 统一入口

```powershell
npm run verify
npm run verify -- --scope airesults
npm run verify -- --scope workmanagement
npm run verify -- --scope chat
npm run verify -- --scope tasks
npm run verify -- --scope frontend
```

`frontend` 不需要测试库，不构成完整通过；其余范围都会先做用例收集、数量底线、前端质量、Node、模拟浏览器、类型与构建、性能和安全检查，再跑对应的实库用例。结果在 `.scratch/verify/<scope>/`。规则见[持续质量保障](continuous-quality.md)和[性能预算](performance-budget.md)。

## 自动测试覆盖不到的

- 接口测试注入合成的 stdio、模型和沙箱，不能证明真实模型的回答质量，也不能证明 Linux 隔离。改提示词、工具说明或升级 Harness 时，另用真实模型试一遍。
- 企业微信内置浏览器、iPhone、手机键盘和真实的企业微信消息，要在真机上看。
