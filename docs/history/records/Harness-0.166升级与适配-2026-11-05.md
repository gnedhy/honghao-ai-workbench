# Harness 0.166 升级与适配

日期：2026-11-05。对象为企业平台内嵌 Codex app-server，不是桌面应用。官方当前稳定版核对为 `rust-v0.166.0`（2026-10-29 发布）。本次仅升级 H08 合成隔离环境，未提交、推送、发布或正式启用。

## 结果与范围

- H08 页面 `http://127.0.0.1:4180/`，API 在 Ubuntu VM 的38088，使用0.166.0；H07页面4179与原0.163.0隔离环境保留。虚拟机地址会变化，启动时仍须查询实际地址，不能照抄历史IP。
- 复用官方 stdio app-server、thread/turn、dynamic tools、skills、问答、目标和 memory/reset。没有另建执行器、技能框架或记忆生成流程，没有新增 UI。
- 产品代码仅调整 `api/codex_runtime.py` 与 `api/personalization.py`；受影响测试和契约同步。71个受保护工作台文件、145个前端及包配置文件SHA不变，47张采购／研发／销售业务表内容不变。
- 预算、并发、模型请求限制和包体口径未放宽。新版内核完整包并列安装，不进入前端包；没有修改依赖锁或前端构建。

## 官方变化与适配决策

| 范围 | 官方实现及本次处理 |
| --- | --- |
| 完整运行包 | 并列安装官方Linux x64 npm分发包，保留配套资源、bwrap、rg和新增的code-mode-host；不再只复制单个可执行文件。版本与摘要固定，不使用浮动latest。 |
| 会话、压缩、权限 | 0.164—0.166包含压缩后历史、恢复时线程设置／权限、启动关闭及中断竞态修复。直接使用原生实现；现有上下文指纹在版本变化时失效，首轮按产品历史重建，不重放旧工具。166同版本续聊已验证原生恢复。 |
| 计划、目标、技能和动态工具 | 使用旧版／新版实际二进制导出的experimental JSON schema对比。当前消费的请求及问答／动态工具字段兼容，无须改前端或重做协议。真实问答、目标和技能流程通过。 |
| 新事件与错误 | 新增可选时间字段和错误分类，不改变现有消费字段；保留现有失败终止与禁止自动重试规则。未为未知事件新增业务动作。 |
| Memory v2 | 按官方规则，新原生档案使用`memories_v2`，已有`memories`目录继续v1。同步适配读目录、跨会话挂载、原生jobs数据库及后台请求校验。版本显式选定，`dual_write=false`，不增加第二条提炼管线；不擅自搬迁已有v1记录。 |
| 记忆清除、备份 | 继续调用官方`memory/reset`；挂载本账号已有的v1、v2和扩展目录，让原生清除两版资料。先禁用旧线程作为记忆来源，避免清除后立即重建。既有备份机制直接保存对应Markdown和SQLite，无新备份格式。 |

Memory v2 调试中发现：原接入层要求请求始终带有`workspaces`。官方该字段是异步Git信息补充，允许省略；真实166请求可以没有它。首次后台请求因此在发往模型前被拒绝。现已允许缺省或空对象；一旦带有其他账号／目录仍拒绝，仍要求workspace-write模式。账号、epoch、模块、预算、原生文件权限与外层隔离校验保持。修复后真实v2整理完成，5次后台请求全部结算，原生job为`done`、无错误，未降低限制或添加重试。

## 版本与校验

安装路径：`/opt/honghao-codex/0.166.0/bin/codex`。下载资产先按官方release摘要校验，再解包；没有复用旧版配套文件。

| 对象 | SHA-256 |
| --- | --- |
| Codex Linux x64 | `b8a11fedf24b2dfb59a70c9e52b030f9a508dcd49cd2dd0d41956f4c785156b8` |
| 配套 bwrap | `77360cb751ccedc5971391444ac86a8a33c15b04d6b4a6fe45f5d25496e62c4c` |
| 模型目录规范JSON | `58d5ee5823efdd60cbba574c2dad3c3663c9933966fd1d1f0497875fa2753391` |

bwrap和模型目录摘要与原版一致，已实测核对。code-mode-host随完整官方包保留；本轮没有开放新的Code Mode、插件安装或联网权限。

## 验证与证据

证据统一位于候选worktree的`.scratch/u166/`。真实运行在Ubuntu22.04非root worker、原有systemd资源限制及账号隔离中执行，不以Windows模拟测试代替Linux验证。

| 验证 | 结果与证据 |
| --- | --- |
| 运行、记忆、业务工具、模式与技能回归 | 初轮78项通过：`targeted4.xml`。随后记忆改动只跑受影响项，最终22个对应场景通过，分见`memory.xml`、`restore.xml`、`metadata.xml`、`restore-v2.xml`。不把重叠复测加为独立用例总数。 |
| 测试环境异常 | 初始本机PostgreSQL端口启动错误导致setup失败，修正测试服务后78项通过。记忆恢复测试曾因Windows临时路径过长失败，缩短为项目内`.scratch/z6`、`.scratch/z7`后v1／v2恢复通过；未放宽超时或改业务代码。原失败证据保留。 |
| 真实查询与升级后续聊 | `continuation-run.json`：0.166查询合成采购数据，3次请求完成；动态工具读取现有服务。 |
| 真实计划问答 | `plan-run.json`和`plan-actions.json`：原生request_user_input出现、回答提交、继续形成计划，3次请求完成。 |
| 真实目标模式 | `goal-run.json`：命令核算202.00元、原生update_goal完成目标，4次请求完成。 |
| 停止 | `stop-run.json`：流开始后停止，终态stopped/user_stop。中途停止的未完整返回用量仍按现有保守记账，不视为零费用。 |
| 技能及交付文件 | `skill-run.json`：复用Documents现有脚本生成Word，5次前台请求完成。`artifact-check.json`：下载200，DOCX ZIP无损坏，XML金额102.00／100.00／202.00正确。成果为`harness166-procurement.docx`，不是新模板设计验收。 |
| 同版本原生恢复 | `resume-run.json`只用1次请求正确复述文件名和202.00元。`final-native.json`及原生rollout核对两个用户输入同属一个native thread，无历史重建前缀。 |
| Memory v2真实整理与清除 | `final-native.json`：原生job done，后台5次调用、21912 tokens，仍受原8次后台上限及总预算约束；生成memory_summary.md。`memory-reset-live.json`：经产品接口读取后，官方memory/reset清空；演示账号的Documents启用状态已恢复。 |
| H08撤权 | `revocation-live.json`：旧会话失效；相关历史、运行、报告及续聊403，列表隐藏。恢复权限后原记录恢复，报告SHA仍为`88cb2243bb713f7ff662e30b1240142366dc7ab3ce9d6147f8b7b87c4e586958`。 |
| 保护边界 | `protected.json`、`final-native.json`：71工作台文件、145前端／包配置文件、47业务表未变化；预算／并发配置逐值不变。4179与4180 readiness均200。 |

原有H01脚本保留当时固定0.160的历史基线，不能用其结论宣称166验收；H04运行验证使用产品VERSION常量。本轮依据当前组合和实际Linux运行验证，不改写旧验收记录。

## 回退与注意事项

升级前保留0.163.0完整安装。VM项目`.scratch/u166/before-h08/`集中保存原H08数据、原生记录、配置、两项改动前API文件及PostgreSQL转储；本机`.scratch/u166/before/`保存修改前文件，`before-hashes.json`保存当前工作区基线。备份含私有记录，应留在受保护项目目录，不对外分享。

回退须先停空闲H08服务，再使用匹配的旧程序、原生缓存和配置；涉及数据库恢复时必须处理快照之后的新记录，不能直接覆盖。不能只把binary指向163并继续写166产生的原生数据库。本轮保留回退材料，未实际做整库回退／恢复演练。

没有重复跑未受影响的前端、包体或完整业务门禁，没有实体手机／浏览器全量回归；没有构造百万token上下文做真实压缩压力测试。H08完整收工门禁、正式启用及旧-32603历史问题继续按原计划，不能用本次升级专项替代。已有v1用户未强制迁至v2；未来迁移须依据官方状态与迁移路径另行验证，不能靠双写或增加预算直接切换。

## 官方依据

- [0.166.0 release](https://github.com/openai/codex/releases/tag/rust-v0.166.0)
- [App-server协议与schema导出](https://learn.chatgpt.com/docs/app-server)
- [官方新档案memory版本选择](https://github.com/openai/codex/blob/rust-v0.166.0/codex-rs/core/src/config/mod.rs)
- [原生memory流水线](https://github.com/openai/codex/blob/rust-v0.166.0/codex-rs/memories/write/src/start.rs)
- [可选Git工作区元数据](https://github.com/openai/codex/blob/rust-v0.166.0/codex-rs/core/src/turn_metadata.rs)
- [官方memory/reset](https://github.com/openai/codex/blob/rust-v0.166.0/codex-rs/memories/write/src/control.rs)
