# CACHE01～CACHE08 离线缓存模拟器与 CACHE07 原型（r2 审核返工版）

本目录代码与 `api/cache_gateway/`（CACHE07 原型）、`tests/cache_gateway/`（原型测试）均为阶段三纯新增交付，不修改 `api/log_observability/` 与任何线上服务代码，未 push、未部署、未重启任何服务。**当前推荐口径：缓存整体优先级下调，暂不生产灰度，仅保留离线原型与复测基线。** 所有策略与总开关默认 `enabled=False`。

## 1. 文件说明

- `extract_readonly_inputs.py`：生产只读输入提取器（r1 输入已冻结复用）。所有 SQL 显式 `SET statement_timeout='20s'` + `BEGIN TRANSACTION READ ONLY` 并自检 `transaction_read_only='on'`。
  - 参数指纹复用阶段二 `sanitize_params`；`crm`/`mes` 参数在 `parameters.arguments`，`airesults` 平铺在 `parameters` 顶层，已分别处理。
  - `mes_sync_log.error` 在 `status='ok'` 行存空字符串，成功批次按 `status='ok'` 判定。
  - r2 修正 `item_exact` 类型分支：上游签名为 `str` 而非 `bool`，不再放入 bool 分支，也不落 `safe` 明文（不影响 `params_digest` 与已冻结 r1 输入）。
- `replay.py`：纯标准库确定性事件驱动回放模拟器。运行时先核对 `input_manifest.json` 全部输入 sha256。
- `run_simulation.py`：两个全新 Python 子进程分别回放并逐字节比对，UTF-8 LF 写出 `cache_sim_results.json` 与 `determinism_check.json`。
- `repro_r2.sh`：**只读核验脚本**，所有临时输出写入 `mktemp -d` 并用 `trap` 清理，绝不改写留档内 `repro_check/` 或 `logs/`（关闭 r2 P2-6）。

## 2. r2 安全与口径整改要点

1. **子集命中率分子修正（P2-1）**：`hit_rate_on_cacheable_success_subset = hits_in_cacheable_subset / candidate_cacheable_success`，其中 `hits_in_cacheable_subset` 只统计「当前到达请求自身也属于可缓存子集」的命中。非成功/非豁免当前请求命中旧好结果的次数单列 `hits_on_non_cacheable_requests`（总 `hits = 子集内命中 + 非子集当前命中`）。`_unit_rate` 与 `assert_unit_interval_rates` 强制所有 `hit_rate*` 字段在 `[0,1]`。
2. **浮点累加与跨机一致性**：`replay.py` 中所有浮点耗时、区间长度与均值求和统一使用 `math.fsum`（整数计数用 `sum`），并采用固定事件顺序与 `json.dumps(..., sort_keys=True)` + UTF-8 LF `write_bytes`，跨 Python 3.10/3.12 与 Linux/Windows 输出逐字节一致。
3. **CACHE07 原型 P1 关闭**：
   - 日期参数保留原始字符串，非严格 `YYYY-MM-DD` 在网关直接不读不写直通上游；仅 `compare` 做 `strip().lower()`，仅 `item_kw`/`item_exact`/`like_pattern` 做 `strip()`；`defaults` 只由 `input_schema` 提取并做类型核对，参数字典键必须全为 `str`。
   - `scope_mode` 真正生效：`turn`（`turn_id` 必填非空且进 `key_material`）、`principal`（含 `principal_id`，同主体跨轮可共享 TTL）、`public_shared`（仅限 `tools/list`、`crm_read_topic` 白名单角色域）。
   - `ServerAuthContext` 与业务 `params` 分离；权限维度为 `None`/空主键时 `permission_scope_incomplete` 直通；`PermissionError`/`ValueError` 策略拒绝显式返回 `policy_rejected`（独立计数），仅存储后端异常走 `cache_fault_passthrough`。
   - `CacheStore` 与 `GenerationClock` 零嵌套持锁（两阶段读写协议消除 AB-BA 死锁）。
   - `datasets` 非空且全部已注册、`snapshot_version` 与当前 clock 一致才允许读写；`snapshot_bound` 实参按真实校验结果传入；`SingleFlight.do_for_key*` 强制完整 `CacheKey` 并通过 `CacheGateway.execute_async` 合并同权限同轮在途上游（仅 leader 写一次缓存）。

## 3. 复跑与测试命令

本地开发环境（worktree 根目录）：

```bash
python scripts/cache_sim/run_simulation.py --input-dir .scratch/cache_inputs --out-dir .scratch/local_out_r2
python -m pytest tests/cache_gateway tests/log_observability
```

服务器 r2 复算与只读核验（不触碰 r1 留档）：

```bash
cd /home/ai/mcp_cache_sim_20261227/r2
python3 scripts/run_simulation.py --input-dir ../inputs --out-dir outputs
bash repro_r2.sh /home/ai/mcp_cache_sim_20261227
```

## 4. 模拟口径关键约定

- 主窗口 W7 = `[2026-12-20 00:00+08:00, 2026-12-27 00:00+08:00)`；W2 对照 = `[2026-12-25, 2026-12-27)`。窗口前 12h 流量预热（Plane M 预热过滤同窗口口径）。
- Plane M 主口径 `excl_test` 仅剔 `test_q15`；`excl_test_and_script` 再剔 `direct_script`（注意非 NATIVE 直连工具会被启发式全判 `direct_script`），另给 `workbench_only_isolated_replay` 与 `hits_by_traffic_class` 分解。
- `partial`、`coverage=other`、业务非成功一律不写缓存；命中反事实节省按命中请求自身 S0 上游调用数/服务端耗时计，不用写入者冷启动耗时放大。
- 同步代际：CRM 批次末 bump（`>1800s` 聚类），另给起止双 bump 敏感性；`reconcile` 与 `recheck --apply` 类写库订正未纳入 bump，未来若重评任何结果缓存，「全部写库/订正路径触发全局代际递增」为硬门禁。
