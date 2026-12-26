# LOG 批次三层日志与问数日报工具

本目录是 `design/mcp-three-layer-log` 分支上的独立原型工具。**只新增独立模块与脚本，未改动工作台或 MCP 线上生产路径，未重启任何服务。**

## 文件说明

- `export_readonly_snapshot.py`：从只读审计日志与 `honghao-postgres` 容器导出可复算输入。
  - 审计日志按一次读取的字节前缀计算 SHA-256，并删除可能含敏感字面量的 `sql` 字段。
  - PostgreSQL 导出每条 SQL 显式 `SET statement_timeout='20s'; BEGIN TRANSACTION READ ONLY;` 并校验 `transaction_read_only=on`；`ai_business_queries.parameters.arguments` 在落盘前即转为 `args_params_digest`（对规范化脱敏参数的哈希）与参数键名列表，不导出参数值原文、消息正文、回答正文或备注。
  - HMAC 密钥文件不存在时随机生成 32 字节并设为 `0600`，密钥不打印、不进入输入清单或日报。
- `daily_report.py`：按指定本地自然日（默认 `Asia/Shanghai`）生成脱敏 JSON 与 Markdown 日报。
- `usage_audit.py`：LOG05 使用层回溯测算。可直接通过只读事务在内存读取 PostgreSQL（原始问数文本不落盘），输出追问、纠错、重生成/编辑回溯边界与反馈历史边界，并对固定种子样本支持人工标签 precision 复算。
- `spotcheck_verify.py`：独立核对脚本（不导入 `daily_report` 统计逻辑）。核验生产审计原始前缀 SHA-256、脱敏副本 SHA-256 与无 `sql` 字段；从原始前缀流式独立复算工具量、非工具帧、分位数、失败数并与日报 JSON 逐项比对；直接只读 SQL 复核工作台外层 bq / run 数；另抽每日最慢 3 条与高耗失败 2 条共 10 条原始记录逐字段核对脱敏副本与慢榜。

原型日志模块位于 `api/log_observability/`：`trace.py`（LOG02）、`redaction.py`（LOG07）、`schemas.py`（LOG03/04/05）、`traffic.py`（LOG06）。全部只依赖 Python 标准库，兼容 Python 3.10 与服务端 Python 3.12。

## 测试

在工作台仓根目录（所有临时目录指向 worktree 的 `.scratch/`）。需使用装有仓库依赖（`httpx2`、`httpx`、`psycopg` 等）的 Python 解释器（例如本机项目 `.venv` 的 `python.exe`；默认 WorkBuddy Python 3.13 未装这些包会收集失败）：

```bash
export TEMP="$PWD/.scratch/tmp" TMP="$PWD/.scratch/tmp" TMPDIR="$PWD/.scratch/tmp"
PY=/path/to/workbench/.venv/Scripts/python.exe  # 或 Linux 的 .venv/bin/python
"$PY" -m pytest --noconftest \
  tests/log_observability tests/test_mcp_business.py \
  tests/test_mcp_connections.py tests/test_business_evaluation.py \
  -k 'not employee_status_ttl' \
  -o addopts='' --basetemp=.scratch/pytest/run -q
```

`tests/log_observability/conftest.py` 显式覆盖根 `tests/conftest.py` 的 PostgreSQL 自动隔离夹具：本目录测试全部为纯内存或本地 `127.0.0.1` 随机端口 mock HTTP 服务，不连接任何数据库。上述组合中唯一 deselect 的 `employee_status_ttl` 用例需要专用本地测试库连接（通过 `tests/helpers.authenticated_client` 连库）；其余 103 项（含现有 MCP 适配器/连接/业务评估 35 项与 `tests/log_observability` 68 项，其中首轮 10 项基础上新增 58 个参数化对抗用例）全部通过。若配置了专用本地测试库，可不使用 `--noconftest` 与 deselect 按仓库标准门禁运行。

## 生成可复算日报（服务器只读方式）

以下命令假定原型包已放在 `<证据目录>/lib/api/log_observability/`（脚本会自动寻找同目录 `lib/`）：

```bash
BASE=/home/ai/mcp_log_design_20261227

python3 scripts/log_analytics/export_readonly_snapshot.py \
  --out-dir "$BASE/inputs" \
  --hmac-key-file "$BASE/.hmac_key" \
  --hmac-key-version kv20261227v1

for D in 2026-12-25 2026-12-26; do
  python3 scripts/log_analytics/daily_report.py \
    --audit "$BASE/inputs/mcp_audit_sanitized.jsonl" \
    --date "$D" --timezone Asia/Shanghai \
    --out-dir "$BASE/outputs_repro" \
    --hmac-key-file "$BASE/.hmac_key" \
    --hmac-key-version kv20261227v1 \
    --workbench-snapshot "$BASE/inputs/workbench_snapshot_sanitized.json" \
    --probe-windows "$BASE/inputs/probe_traffic_windows.json" \
    --q09-regression "$BASE/inputs/q_last_regression.json" \
    --registry "$BASE/inputs/registry_for_report.json"
done
```

审核复算时：
1. `inputs/input_manifest.json` 给出原始审计文件读取字节数 `bytes_read_prefix` 与 `sha256_of_exact_prefix_bytes`。可用 `head -c <bytes_read_prefix> /opt/honghao-ai-workbench/.data/mcp_audit.log | sha256sum` 独立核对生产前缀未被改写。
2. 各冻结输入文件的字节数与 SHA-256 均在清单中。示例已把输出写到独立目录 `outputs_repro`（r2 留档重跑用 `r2/outputs`），不要指向原 `outputs/` 留档目录以免覆盖。字节级一致的前提与边界：
   - 必须固定相同 OS 换行与 Python 小版本语义；脚本现已对 JSON/Markdown 显式使用 `newline="\n"` 固定 LF，并对均值与耗时累加使用 `math.fsum` 补偿求和，消除了 Python 3.10 朴素 `sum`（如 `sum([0.4]*19+[0.5])` 得 `8.100000000000001` 使 `n=20` 均值半分舍入为 `0.41`）与 Python 3.12 补偿求和（均值 `0.4`）之间的差异。
   - 若审核方直接对比首轮 r1 旧脚本输出，需注意 r1 未使用 `math.fsum` 且 Windows `Path.write_text` 默认写 CRLF；r1 跨 Windows/Linux 字节完全一致仅在相同 OS 行尾与 Python 小版本下成立。
3. 如需审核人员独立手算分位数，可用线性插值公式 `(n-1)*q` 对当日非 `test_script` 工具调用的 `duration_ms` 复算。

## 指标口径与分母

1. **调用量与流量**：
   - `tool_calls_total` 只含 `method == "tools/call"`。`initialize`、`tools/list`、`ping` 等非工具协议帧单列（同时给出 `non_tool_to_tool_ratio`）。
   - `mes_query_sql` 函数内部额外直写的无 `method` 裸 SQL 审计行单列并排除出工具调用分母（避免与 `RoleEnforcement` 中间件记录重复计数或混入直接函数调用）。
   - `traffic_class` 主类为 `human / auto_followup / test_script / retry / unknown`，辅以 `traffic_class_source`（`explicit_header / token_identity / client_ua / heuristic / unknown`）。
   - 优先级（防伪造返工后）：已知测试 caller / 显式测试强制 caller 列表（`token_identity`）> 已知自动化 caller（`token_identity`）> 服务端验证真人身份参数 `verified_human_identity=True`（默认 False，共享 `admin` token 不直接判真人，`token_identity`）> 客户端自报 traffic class / 重试头（来源强制 `explicit_header`，客户端自报 `X-Traffic-Class-Source: token_identity` 一律忽略）> `retry_no` 启发式 > 探针 sidecar 窗口（±10 秒，`heuristic`）> 工作台 `business_query` 区间重叠（`human` 仅作 `heuristic` 上界）> `unknown`。已知测试/自动化 caller 不能被 `X-Traffic-Class: human` 洗白。
   - 业务意图 `intent_source` 枚举为 `registry_overlay`（命中注册表 metric_id 但意图来自代码内 `METRIC_INTENT_OVERLAY`，非注册表原生 intent 字段）、`rule`、`unknown`。
   - 测试内重试（如 `test_script` 且 `retry_no>0`）保留 `test_script` 主类并设 `is_retry=true`；未识别来源的重试才可单独归入 `retry`。
   - 主指标默认剔除 `test_script`，但保留 `unknown` 并单列其占比，绝不把 `unknown` 算作真人。日报同时给出 `human` 中 `heuristic` 来源的数量。
2. **Top-N**：
   - 只输出 `listed_item_count`（实际列出标签项数）与 `requested_top_n`，不写“覆盖 N 个业务”。
   - 业务意图分母为 primary 工具调用总数；指标 ID 同时给出 primary 总分母与已知 `metric_id` 分母。旧审计不记录 `metric_id`，故通常已知指标分母为 0、指标 Top 列表为空并写明原因。
3. **慢查询**：
   - 按工具与业务意图给出有 `duration_ms` 的 `count` 及缺失耗时数、均值、P50/P95/P99 与最大值；分位数用线性插值 `index=(n-1)*q`。
   - 最慢 Top 10 输出 `trace_id`（旧审计为 `null`，`legacy_request_id` 单独字段保留 A04 关联能力，绝不冒充 W3C trace_id）、脱敏记录引用哈希与参数摘要（无参数时明确写未记录）。测试流量耗时另作参考单列。
4. **信封非成功与异常（不再称“业务失败率”）**：
   - 统一 `business_ok` 由 `schemas.compute_business_ok(ok, error_code, exc)` 计算（`ok=True` 且 `error_code` 与 `exc` 均为空/None 才为真），`TechnicalLog.build`、`from_legacy_audit` 与日报三处共用。
   - `business_envelope_rejection`（`ok=true` 且 `error_code` 非空、无异常）与 `exception_failure`（`ok=false` 或 `exc` 非空）互斥且完备，二者之和等于信封非成功分子。标题与表头统一为「工具返回信封非成功码分布（含参数守卫主动拒绝）」。
   - 输出 `guard_rejection_summary`（`parameter_rejected` 及 `parameter_rejected+permission_denied` 占比）与每个错误码/大类的 `is_guard_rejection` 标志；守卫主动拒绝不得统称系统故障。
   - 输出 `workbench_interval_overlap_split`：区间取自 `ai_request_usage(purpose='business_query')` 的 `[created_at-0.05s, COALESCE(settled_at,created_at)+0.05s]`，写明 ±0.05s 容差与区间估算误差边界（`settled_at` 后异步调用落区间外、外部脚本恰在查询窗口执行落区间内，故不等于精确真人标签）。
   - 显著写明两日 primary 测试剔除口径不同（12-25 sidecar 未上线 test=0、12-26 剔除 508）与 `unknown` 占比 87.63%/92.22%，两日信封非成功率不可直接对比趋势。
5. **重复与模型轮次**：
   - MCP trace 口径仅在输入有 `trace_id` 时计算：同 `trace_id` 内按时间排序，相同 `(tool, params_digest)` 第 2 次及以后计为 `extra_repeat_calls`；相邻比较要求紧邻前一条也有已知签名（未知签名打断相邻，避免误判）。同时给 `trace_id` 缺失与参数摘要缺失数量。旧日志的“相邻同工具”只作为代理单列，明确不当作参数重复。
   - 工作台外层 `business_query` 子集有 `run_id` 与脱敏规范化参数哈希，可精确计算同 run 重复、相邻连续重复与单问外层调用次数分布（同时给含 0 调用的全 run 分母与有 bq 的 run 子集分母）。注意一次外层 `business_query` 可扇出多次上游 MCP 调用；`ai_business_queries` 还含 `airesults` 等非 MCP scope，故同时输出全 scope 与 `mcp_crm_mes_scopes_only` 两套口径。
   - `usage_audit.py` 同时输出 `submission_origin_of_accepted_user_messages`：由于前端 `ReplyVisual.tsx` 对按钮/表单/`FollowUpItem` 统一走 `onFollowUp→draft.submit` 且不写来源字段，数据库只能用前一条助手 visual DSL 标签匹配保守识别 UI 点击/表单回填；`no_ui_action_evidence` 仅为手输上界，不能反证纯手输。
   - 模型轮次：`MCP 单侧不可见`，必须取自工作台 `task_runs.model_requests`（并给出 `model_network_ms` 与端到端时间）。

## LOG05 `usage_audit.py` 人工 precision 复算流程

首次无标签运行生成固定种子（seed=20261227）样本 ID：

```bash
python3 scripts/log_analytics/usage_audit.py \
  --from-postgres-container honghao-postgres \
  --start-date 2026-12-20 --end-date-exclusive 2026-12-27 \
  --out "$BASE/outputs_repro/usage_retrospective_7d_unlabeled.json"
```

输出中的 `precision_sample_message_ids_server_only` 仅放服务器留档。人工核对后写 `labels.json`（格式 `{pool_name: {message_id: 0或1}}`，不含原文），再加 `--labels-file labels.json` 重跑：脚本验证标签 ID 属于对应固定样本，计算已标注数、真阳性数/精度、Wilson 95% 置信区间和未标注数；严格规则 0 命中时精度写 `null` 而不伪造 100%，并用更宽候选关键词规则的抽样精度展示词面规则误报。标注准则见输出 `precision_labeling_guideline_server_only`（followup 与 correction 是不同任务，同一消息可分别为 1 和 0，例如“改成更正式的语气”属于承接上下文的表达修改追问，但不是事实/口径纠错）。本次实测服务器留档 `inputs/labels_7d.json` 与 `outputs/usage_retrospective_7d.json` 可直接复算。
