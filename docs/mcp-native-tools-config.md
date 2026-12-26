# MCP 工具白名单配置说明（HONGHAO_MCP_NATIVE_TOOLS）

适用版本：feat/mcp-native-allowlist-config 分支起。此前白名单硬编码在 `api/mcp_business.py` 的 `NATIVE` 中，每次 MCP 服务新增工具都要改代码重新发布；现在支持通过环境变量指向 JSON 配置文件来放行工具，改配置重启即可。

## 一、配置文件示例

新建 `/opt/honghao-ai-workbench/.data/mcp_native_tools.json`（路径与文件名可自定）：

```json
{
  "crm": [
    "get_account_profile",
    "get_customer_orders",
    "list_scenes",
    "ask_scene",
    "list_views",
    "describe_view",
    "query_view",
    "query_performance",
    "resolve_product",
    "ask_metric",
    "read_topic"
  ],
  "mes": [
    "get_running_mos",
    "get_mo_status",
    "get_production_summary",
    "get_mo_yield",
    "get_machine_output",
    "get_qms_adjustment",
    "get_mo_time_chain",
    "get_warehouse_efficiency",
    "get_check_wait_time",
    "get_item_catalog",
    "list_views",
    "describe_view",
    "query_view"
  ]
}
```

说明：

- 顶层只允许 `crm`、`mes` 两个来源键（与工作台配置的 `honghao-crm` / `honghao-mes` 对应），出现其他键整份配置视为无效。
- 工具名不带 `crm_` / `mes_` 前缀（前缀由来源键决定），必须是 `[a-z][a-z0-9_]*` 格式的小写名称。
- 同一来源内工具名不得重复。
- `query_table`、`aggregate_query`、`query_sql` 属于自由 SQL 类高风险工具，禁止出现在配置中，写入即整份配置无效。
- 工具名中含写入/管理类片段（`write`、`insert`、`update`、`delete`、`create`、`drop`、`alter`、`truncate`、`merge`、`upsert`、`exec`、`execute`、`admin`、`config`、`manage`、`grant`、`revoke`、`reset`、`deploy`、`publish`、`import`、`upload`、`permission`、`secret`、`token`、`credential`）同样禁止配置放行——未来上游新增的写入类、管理类工具不能仅凭配置开放给员工问答，必须先修改代码明确其边界；如某工具确属只读却被误拦，请改代码将其明确豁免后再配置。
- 空数组 `[]` 表示**明确关闭**该来源。

## 二、启用方式

1. 写好配置文件，确认 JSON 语法正确：`python -m json.tool <配置文件路径>`。
2. 给工作台服务进程设置环境变量（systemd 场景写入对应的 user service 单元或环境文件）：

   ```ini
   Environment=HONGHAO_MCP_NATIVE_TOOLS=/opt/honghao-ai-workbench/.data/mcp_native_tools.json
   ```

3. **重启服务生效**（读取发生在进程启动时，暂不支持热更新）：

   ```bash
   systemctl --user restart honghao-ai-workbench
   ```

4. 验证：日志中应出现 `MCP native allowlist 生效自 <路径>（crm=N 个工具，mes=M 个工具…）`；在工作台内执行一次 `tools` 目录查询，确认放行的工具列表与配置一致。

## 三、各状态下白名单的行为（权限收紧 / fail-closed）

| 状态 | crm / mes 可用工具 | 日志级别 | 说明 |
| --- | --- | --- | --- |
| 未设置环境变量 | 内置默认名单（与当前线上行为一致） | — | 兼容现有部署 |
| 环境变量已设置、文件正常 | 按配置生效 | WARNING | 配置即唯一事实 |
| 配置中某来源写空数组 `[]` | 该来源关闭（拒绝该来源全部查询） | WARNING | 明确关闭，不是异常 |
| 配置中未声明某个来源 | 该来源**关闭** | WARNING | 未声明≠沿用默认，避免权限悄悄恢复 |
| 配置文件丢失 / 损坏 / 校验不通过 | **全部来源关闭** | ERROR | 绝不回落默认名单——配置异常不能导致权限自动扩大 |

关键原则：一旦显式设置了 `HONGHAO_MCP_NATIVE_TOOLS`，默认名单不再兜底。因此收缩名单后即使配置文件意外丢失，也只会“拒绝查询并记 ERROR”，不会恢复全部 11+13 个工具。服务本身照常启动，其他功能（问答、知识库、通讯录等）不受影响。

被拒绝的查询在工作台内的表现为固定提示“此服务未授权所选只读资源。”，不会把内部错误暴露给提问者。

### 来源关闭后三类入口的实际权限边界

| 入口 | 来源关闭后的行为 | 说明 |
| --- | --- | --- |
| 原生工具（`query_view`、`ask_metric` 等） | 拒绝查询 | `validate_read` 与 `read()` 双层拦截 |
| 派生工具（`sample_counts`、`machine_output_ranking`） | 拒绝查询 | 派生工具依赖的上游原生工具不在白名单内即拒绝：`READS` 派生时按“所需工具全部在白名单内”过滤，`read()` 层再按 `NATIVE` 实际状态复核一次（即使派生关系失同步也不得绕过） |
| `tools` 目录查询 | 正常返回，但列表为空 | 只展示当前实际放行的资源；来源关闭时不泄露工具定义，也不列派生工具 |
| 通讯录 `people`（crm 来源下） | **仍然可用** | 明确设计：通讯录数据来自企业微信通讯录同步，不经过 CRM/MES MCP 上游，授权独立（由通讯录同步配置决定）。关闭 crm 来源只关闭 CRM 业务数据，不影响查同事 |

## 四、异常回滚

- **误配置导致查询被拒**：修正配置文件后重启即可。
- **需要临时恢复全部默认权限**：删除（或注释掉）`HONGHAO_MCP_NATIVE_TOOLS` 环境变量并重启服务，回到内置默认名单——这是唯一回到默认名单的途径。
- **需要永久回到旧硬编码行为**：回退本分支代码（`NATIVE` 重新指向 `NATIVE_DEFAULT` 即内置默认名单）。

## 五、校验规则清单（配置无效的判定）

出现以下任一情况，整份配置视为无效，全部来源按 fail-closed 关闭并记 ERROR：

1. 文件不存在、无读取权限、编码错误或 JSON 语法损坏；
2. 顶层不是 JSON 对象，或来源键不是 `crm` / `mes`；
3. 来源的值不是字符串数组，或元素不是 `[a-z][a-z0-9_]*` 格式；
4. 同一来源内存在重复工具名；
5. 出现 `query_table` / `aggregate_query` / `query_sql` 等自由 SQL 类高风险工具；
6. 工具名含写入/管理类片段（见“配置文件示例”一节的清单），未来新增此类工具必须先改代码明确边界，不能仅凭配置开放。
