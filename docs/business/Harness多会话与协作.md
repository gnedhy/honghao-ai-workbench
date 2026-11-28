# Harness 0.171 多会话与协作

## 运行与进度

不同业务会话独立执行。权限、运行记录与模型费用归属到发起人，停止操作使用原生 threadId 与 turnId。代理逐一登记本轮的上游连接，停止、撤权和服务关闭时一并清理。供应商已收到请求但未返回用量时，沿用待核算账本。

计划和目标模式接收 turn/plan/updated，在处理记录中显示待处理、进行中、已完成的步骤。只接收本轮、本线程的更新，同一列表原位更新，最终计划与回答继续按业务来源权限读取。[官方步骤通知](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/app-server-protocol/schema/typescript/v2/TurnPlanUpdatedNotification.ts)

聊天和工作开始生成后可向原轮次补充文字。`turn/steer` 使用原线程和活动轮次，确认后保存消息，重复提交复用原请求标识。已通过产品 HTTP 接口、PostgreSQL、官方 0.171.0 程序和本地受控模型验证：模型在同一轮后续请求中收到了补充，重复请求只保留一条记录。[原生补充接口](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/app-server-protocol/schema/typescript/v2/TurnSteerParams.ts)

侧栏通过当前账号的事件流接收状态变化，连接或重连时重新读取授权列表。管理员「运行监控」结合持久运行记录和原生线程通知展示阶段；任务结束以原生轮次完成事件及系统最终处理结果为准。[原生线程状态](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/app-server-protocol/schema/typescript/v2/ThreadStatus.ts)

## 纯文本子任务试点

运行时 JSON 的可选布尔项 text_subagents 默认关闭。启用后，仅无工作台业务读取权限、CRM/MES 授权、资料空间或技能权限的普通聊天可进入。含历史业务来源、已选文件、技能或有效记忆的运行也排除。工作模式继续使用既有工具。

符合条件的主会话可使用 Harness 原生 spawn_agent 和 wait_agent。代理复用实际运行时提供的工具参数，将协作命名空间转换为平面函数，并在回传时恢复原生名称。子线程只收到本轮主线程委派的文本，不加载父会话历史，不开放工具。归属按 session_id、parent_thread_id、root_turn_id 与本轮委派记录核对。子任务结果连同来源写回父线程对应的工具结果，最终回复由父线程生成。供应商请求复用该员工和该轮的额度与账本。临时预留被在途请求占用时等待释放，超过预算仍阻止发送。[原生线程关系](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/app-server-protocol/schema/typescript/v2/Thread.ts) · [原生协作事件](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/app-server-protocol/schema/typescript/v2/ThreadItem.ts) · [DeepSeek Responses 工具格式](https://api-docs.deepseek.com/zh-cn/api/create-response/)

### 验证范围

官方 Windows 0.171.0 app-server 使用独立 CODEX_HOME、Windows 只读策略、隔离 PostgreSQL 和本地模拟 Responses 服务。通过产品运行入口验证了派发、子线程无工具、父线程等待并引用子任务结果，以及同一父运行的请求归账。直接去除命名空间后，原生返回 unsupported call；恢复命名空间后成功。停止及撤权用阻塞的子线程响应验证，服务关闭另用同轮两条阻塞的代理连接验证。测试入口为 tests/test_native_collaboration.py 和 tests/test_ai_proxy_concurrency.py，真实二进制测试接受 HONGHAO_TEST_NATIVE_AGENT_BINARY。

该验证没有使用真实供应商，也未验证 Linux 部署沙箱。候选服务维持默认关闭。业务子任务仍需实现子线程动态工具归属、父回答和报告继承子查询来源后的撤权检查，以及多个子任务写成果时的文件版本归属。无需另外实现子任务调度器。每个会话允许的子线程数可复用 agents.max_concurrent_threads_per_session；该配置只影响原生子任务。[官方版本配置](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/core/config.schema.json)

## 其它原生能力评估

| 能力 | 当前判断 |
| --- | --- |
| 分支会话（`thread/fork`） | 适合从同一份采购分析另开一个假设做对比。尚未接入。采用时应继承原会话的资料版本与业务来源，便于原会话和分支在撤权后分别校验访问。[分支参数](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/app-server-protocol/schema/typescript/v2/ThreadForkParams.ts) |
| 查询已加载线程（`thread/loaded/list`） | 只覆盖当前原生进程。管理员需要查看多个进程及最近结束的运行，继续由系统现有记录提供。[查询参数](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/app-server-protocol/schema/typescript/v2/ThreadLoadedListParams.ts) |
| 用量与上下文 | 已接收 `thread/tokenUsage/updated` 和原生上下文压缩项，费用按系统账本中的请求及其实际返回用量核算。 |
