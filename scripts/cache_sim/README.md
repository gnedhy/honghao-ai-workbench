# CACHE01～CACHE08 离线缓存模拟器与 CACHE07 原型

本目录代码与 `api/cache_gateway/`（CACHE07 原型）、`tests/cache_gateway/`（原型测试）均为阶段三纯新增交付，不修改 `api/log_observability/` 与任何线上服务代码，未 push、未部署。

## 1. 文件说明

- `extract_readonly_inputs.py`：生产只读输入提取器（只在服务器 `/home/ai/mcp_cache_sim_20261227` 环境执行）。所有 SQL 均显式 `SET statement_timeout='20s'` 并在 `BEGIN TRANSACTION READ ONLY` 中执行，且自检 `transaction_read_only='on'`。
  - 参数指纹复用阶段二 `api/log_observability/redaction.py` 的 `sanitize_params`（同参 `params_digest` 为纯确定性 sha256，含白名单明文字段、敏感值域隔离 HMAC 与 `omitted_values_hmac`，不依赖参数原文落盘）。
  - 仅落安全枚举/日期/分页/view_name 与 `*_hmac` 字段；原始提问文本、参数敏感原文、产品词、客户名绝不写入输入文件。
  - `ai_run_events` 的 `progress.detail` 只在内存解析出 `coverage.status` 枚举与布尔标志后丢弃原文。
  - 注意两种真实表结构差异：`crm`/`mes` 参数在 `parameters.arguments`；`airesults` 参数平铺在 `parameters` 顶层（无 `arguments` 子键），提取器已分别处理并避免不同 `id`/`page` 被算成同一空参数哈希。
  - 注意 `mes_sync_log.error` 列在 `status='ok'` 行存空字符串而非 NULL，因此 MES 成功批次按 `status='ok'` 判定。
- `replay.py`：纯标准库、纯确定性事件驱动离线回放模拟器。运行时先逐个核对 `input_manifest.json` 中全部输入文件 sha256。
- `run_simulation.py`：在临时目录启动两个全新 Python 子进程分别跑 `replay.py`，逐字节比对后写出 `cache_sim_results.json` 与 `determinism_check.json`。

## 2. 复跑命令

在服务器留档根目录 `/home/ai/mcp_cache_sim_20261227`（AI 用户）执行：

```bash
cd /home/ai/mcp_cache_sim_20261227
python3 scripts/run_simulation.py --input-dir inputs --out-dir outputs
```

或直接执行一键核验脚本（会重跑两遍并与 `outputs/cache_sim_results.json` 做 `cmp` 字节比对）：

```bash
bash /home/ai/mcp_cache_sim_20261227/repro_commands.sh
```

本地开发环境（在 worktree 根目录）：

```bash
python scripts/cache_sim/run_simulation.py --input-dir .scratch/cache_inputs --out-dir .scratch/local_out
```

原型与阶段二组合测试（在 worktree 根目录，使用工作台 venv）：

```bash
python -m pytest tests/cache_gateway tests/log_observability
```

## 3. 模拟口径与关键约定（复核必读）

1. **窗口**：主窗口 W7 = `[2026-12-20 00:00:00+08:00, 2026-12-27 00:00:00+08:00)`；对照窗口 W2 = `[2026-12-25 00:00:00+08:00, 2026-12-27 00:00:00+08:00)`。事件驱动回放按请求实际开始时间 `t0` 计入窗口，窗口前 12 小时流量仅作预热（Plane M 预热参与查缓存与写入但仅在窗口内计数；Plane W 实测窗口前 12h 留存 bq 为 0 条）。
2. **流量口径**：
   - Plane M 主口径 `excl_test` 仅剔除 `test_q15`（显式测试 caller、探针 sidecar 测试窗口与 Q 回归窗口，前后各外扩 10s），保留 `workbench`、`laiyang`、`direct_script`、`direct_other`；另给 `excl_test_and_script`（再剔 `direct_script`）与 `all` 对照。
   - 严格口径 `excl_test_and_script` 下，`crm_read_topic`、`crm_resolve_product`、`mes_resolve_item` 非测试候选几乎归零，原因是 R4 会话启发式把「含非 NATIVE 白名单工具」的会话整体判为 `direct_script`；而这些工具恰不在工作台 NATIVE 白名单内。因此两种口径并列报告、绝不混称。
   - 非候选测试流量在构造回放序列前已剔除，既不查缓存也不写共享缓存。
3. **命中率分母**：主命中率分母 = 窗口内该层目标范围的全部候选请求（含 `partial`/错误/拒绝等必 miss 请求）；同时给出 `candidate_cacheable_success` 子集命中率与 `hits_share_of_scope_requests`。命中节省采用本次命中请求自身在 S0 的真实上游执行次数与服务端耗时（避免写入者冷启动慢请求耗时被反复放大），服务端耗时为服务器资源时间总和而非用户墙钟。
4. **在线回放（无事后选择偏差）**：所有请求到达时先查缓存，miss 穿透上游并在完成时刻检查 `generation token` 与可缓存资格后写入；不允许「先按响应哈希筛选再统计命中」。`partial`（工作台 `coverage_status='partial'`）、`other`/未解析覆盖状态、业务非成功（`ok=True` 但 `error_code` 非空等）一律不写。Plane M 审计无信封内 `partial` 字段，仅以审计可见 `biz_ok` 判定，已在 JSON 注明该可见性边界。
5. **同步失效时间线**（非固定 5 分钟拍脑袋过期）：
   - CRM：`crm_sync_log` 无错误且 `mode in (incremental, full_init, formula_refresh)` 的实体完成时间按相邻间隔 `>1800s` 聚类为一个批次，批次末实体 `finished_at` 触发 `dataset_generation` bump（W7 内 87 个批次）；产品映射与组织映射分别用各自相关实体批次完成 generation bump（各 41 次）。
   - MES：`mes_sync_log` `status='ok'` 且 `mode='refresh'`（排除 selftest），W7 内完成聚类批次 14 次（约每日 12:41 与 23:41 各一次）。
   - 工作台跨源结果缓存使用 CRM/MES 合并全局 generation；另提供批次起止双 bump（W7 内 180 个 bump 时刻）敏感性，以及不绑 generation 仅 TTL 过期（`TTL_only`）对照。
6. **跨机一致性**：`cache_sim_results.json` 不写入运行时间戳、随机数或主机名，排序键序列化，因此本地与服务器在相同输入 sha256 下输出文件字节完全相同；`determinism_check.json` 记录当次 Python 版本与脚本 sha256（Python 小版本不同时该元文件自身哈希可不同，但 `cache_sim_results.json` 哈希必须一致）。
