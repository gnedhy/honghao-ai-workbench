# H07 技能隔离候选

2026-10-28经用户确认，H07已确认范围内的开发与隔离验收已闭环，见[收工复核](../history/records/H07收工验收-2026-10-27.md)。原会话重启和PDF完整流程已补齐[真实隔离证据](../history/records/H07两项补验-2026-10-28.md)；旧-32603历史原因仍待追溯。未提交、发布或正式启用；后续[H08](项目AI工作区-H08业务只读查询.md)单独验证，不并入本记录。下方日期段落保留各轮实现与证据。

2026-10-22：用户确认独立“技能”导航、普通用户管理本人技能。继续复用个性化界面，不增加指令导入、导出或版本历史。未提交、推送、发布；工作台代码保持冻结。

## 当前实现

- 左侧顺序为新聊天、文件库、技能、任务面板。技能页隐藏会话上下文侧栏，详情复用 Drawer，导航与缺省图标使用 BookOpen。
- 上传 SKILL.md／ZIP，默认停用。启用、移除、项目范围、所有权和运行时冻结快照由后端校验。
- 列表显示图标、名称、说明与启用状态；详情包含概览、开关、可展开的 Markdown 说明、文件清单和来源。
- “创建技能”启用本人 Skill Creator，进入工作模式并选中技能，填入可编辑草稿，不自动发送。模型写出 outputs/技能名称/SKILL.md 及同目录脚本、图片等资源后，整目录归档为一个 .skill.zip，成果行提供“保存技能”。
- 保存时仅接受当前用户有权下载的生成成果，验证内容摘要；对新成果保存完整 ZIP，兼容旧 SKILL.md 的同目录归档文件；复用技能包的路径、编码、大小检查。资源按原字节保存和加载，保存阶段不执行脚本。首次保存默认停用，同一成果重复保存不会创建重复技能。
- 原生解析、自动匹配和显式调用继续使用固定 Codex 0.171.0 的 skills/list、skills/config/write、turn/start；没有另建技能匹配器。
- 修复开启记忆时先结束运行、后归档导致成果被拒绝的问题：先归档，再结束前台运行和启动后台记忆，避免重复归档。
- 官方目录包含 Skill Creator 与 PDF，固定 openai/skills 的 49f948faa9258a0c61caceaf225e179651397431；原文件、逐文件 SHA256、许可证在 api/bundled_skills。默认停用，各账号独立。

## 本轮真实演示

预览入口：http://127.0.0.1:4179/ 。当前运行本轮实际构建产物，不是静态假页面。独立账号 H07 技能演示，模型 DeepSeek Flash。

1. “采购算术核对技能创建”会话通过真实模型和工具生成 purchase-arithmetic/SKILL.md。
2. 点击“保存技能”，在技能库找到默认停用的新技能并启用；重复保存返回同一技能。
3. 新建工作，选择该技能，输入合成物料 A、数量 71、未税单价 29、税率 13%。
4. “物料A采购金额核对”会话展示原生准备技能、实际 Python Decimal 命令和最终表格：2059.00／267.67／2326.67。

成功创建运行：6f09746a-6c6b-4d28-8c42-ef588325b179；成功调用运行：6ade3c33-34d0-4ec6-9f57-0e3ca3bb9218。首次生成触及单次输出限制的失败保留在会话中，后续使用短命令完成，未提高模型或包体预算。

环境仅为本轮隔离候选：远端 /home/h04worker/h06-files-20261015/source/.scratch/h07-live，独立数据库 honghao_h07_live_test，API 38087；本地隧道 8087、预览 4179。原有演示、数据库与正式服务未替换。启动入口及证据均在当前 worktree 的 .scratch/h07 下，凭据不写入本文。

## 验证

- 技能、成果与运行时共 59 项定向测试：初跑 56 通过，3 个旧迁移夹具因新增第 33 版失败；修正版本断言及历史文件范围后，这 3 项复测通过。证据 final-scoped.xml 与 final-migrations.xml。
- TypeScript、CSS Modules 命名测试通过；6 项 Markdown 解析回归通过。
- 实际构建版验证了技能列表、说明展开／收起、成果保存和历史结果；390px 手机详情无横向溢出。
- 71 个冻结工作台文件 SHA256 与 .scratch/sync/workbench-readonly.json 一致。
- 原包体门禁通过：首屏 JS 156.60 / 160 KiB、首屏 CSS 45.64 / 50 KiB、总 JS 399.30 / 400 KiB、总 CSS 59.79 / 60 KiB。三个工作台增量预算也通过。预算文件未放宽。
- 精简只清理无引用的旧会话演示数据和旧技能／工作流侧栏原型，把小型技能页放回主包、说明渲染继续按需加载；未采用试验中的压缩参数、CSS 命名或依赖替换。

证据目录：.scratch/h07/；重点为 final-bundle.json、final-dist/、real-model-evidence.json、real-skill-saved.png、real-skill-used.png、final-mobile-detail.png。

## 完整技能包补充验收（2026-10-22）

- 真实模型生成 illustrated-check/SKILL.md、scripts/report.py、assets/badge.png；平台整体归档为 illustrated-check.skill.zip，在页面保存、启用后，新会话显式选择并调用。
- 创建运行 48ba09d3-f945-4cfd-bfd6-88dee2cc5a23（4 次模型请求）；调用运行 30c64044-0b49-4e27-a478-05896a966a95（6 次模型请求），均完成。实际命令执行 .agents/skills 下已保存的 report.py，未改写脚本。
- 脚本相对自身路径读取 2×2 PNG，SHA256 为 2d8cfdb8c8da042145179a5c216b5ca859291e03166b6384b716bb0648635abf，与下载的原始生成包逐字节核对一致。Decimal 结果为 2059.00／267.67／2326.67；输出文件 illustrated-check-result.txt 可下载。
- 调用时模型另复制了一份技能交付包并增加 references/README.md；调用证据显示实际执行的是已保存技能目录里的脚本，没有把副本当作原始保存证据。
- 原复杂 DOCX 生成尝试先触及模型预算；续跑一次 model_failed，随后续跑在 context 阶段被运行时拒绝（-32603）。失败保留在旧会话及证据中；新独立会话简化任务后成功，没有提高预算。DOCX 图片嵌入及失败会话恢复未判定验收通过。
- 32 项定向用例：初跑 30 通过，2 个 Windows 夹具问题（长路径、大小写不敏感文件名）修正后复测通过。覆盖完整保存、重复保存、所有权隔离、原生加载、相对图片读取、包大小、嵌套包、硬链接与普通成果白名单。TypeScript 通过。
- 实际构建包体通过：首屏 JS 156.62 / 160 KiB，总 JS 399.31 / 400 KiB；首屏 CSS 45.64 / 50 KiB，总 CSS 59.79 / 60 KiB。预算未改，71 个冻结工作台文件保持一致。
- 证据：.scratch/h07/package-real-evidence.json、package-archive-evidence.json、illustrated-check.skill.zip、illustrated-check-result.txt、package-saved.png、package-used.png、package-scoped.xml、package-retest.xml、package-bundle.json。预览 4179 保持启动，未提交、推送或发布。

## 尚未覆盖

完整门禁仍留到收工前。技能目录之外的成果仍沿用原文档格式白名单；技能包继续遵守压缩前后 1 MiB 限制，以及原成果文件数和总大小上限。任意依赖安装和所有文件格式不在本轮验收范围。

PDF 的 reportlab、pdfplumber、pypdf、Poppler，以及 Skill Creator 辅助脚本的 PyYAML，仍需按具体运行环境独立验证；内置官方包不等于依赖已安装。本轮仅验证标准库脚本和 PNG 完整链路，不把 PDF 依赖和其他脚本运行环境判为已验证。

临时构建探针的批量清理被自动审批策略阻止，仍保留在项目 .scratch/h07 内；未绕过策略删除，未触及数据库或演示环境。

## 2026-10-23 界面复测

隔离服务恢复至 4179，重新通过浏览器登录。真实模型生成 demo-blue-badge 包并保存；390×844 手机尺寸验证技能详情、说明展开、文件清单与启用操作，页面和抽屉均无横向溢出。修复成果文件名与版本信息连在一起的问题（元数据独占一行）；当前页面保存成功后按钮变为禁用的“已保存”。重新进入页面时仍由后端幂等保存保证不重复创建。TypeScript、实际构建和原包体门禁通过：首屏 JS 156.65 / 160 KiB，总 JS 399.36 / 400 KiB；CSS 预算通过。71 个工作台文件未改。完整门禁仍留到收工前。

手机界面完成新技能选择及真实调用，运行 1fa2ce88-02fe-40e6-ba29-43f2e76c4351 完成，输出 check-result.txt 内容已下载核对：102.0、PNG 2×2。重复保存仍只有一个技能；手机命令展开／收起和长路径换行无页面横向溢出，桌面下载反馈正常，浏览器无 error/warn。证据 ui-demo-evidence.json、ui-mobile-saved.png、ui-mobile-detail.png、ui-mobile-command.png、ui-desktop-result.png、ui-bundle.json 均在 .scratch/h07。手机验证使用390×844浏览器视口，未验证真机键盘。

## 官方 Documents 与 Presentations 原包目录

2026-10-23 加入用户指定的本机官方 openai-primary-runtime 26.1017.22136 技能包及官方图标；说明、脚本和参考文件保持原字节，排除运行时 pycache，sources.json 固定版本及逐文件 SHA256。Documents 81 文件／473764 字节，Presentations 62 文件／724468 字节，均在现有包大小与数量预算内。默认停用，详情明确依赖未验证；Codex 专用工作区依赖加载器、Artifact Tool、渲染和云端连接器未随技能文件接入，不能称为已具备完整 Word/PPT 生产能力。未增加前端依赖或修改预算。实时 API 列表、详情、图标与默认停用检查通过；原目录集成测试因本地测试数据库连接超时未运行，完整门禁留到收工前。


## 2026-10-23 文档适配与输出截断排查（未完成端到端验收）

用户批准采用开源适配方案。Documents/Presentations 改为明确标注的内置适配版，原官方包保留为来源证据；实际运行使用 python-docx 1.2.0、python-pptx 1.0.2，依赖锁定见 scripts/fixtures/artifact-runtime-requirements.txt。隔离 Linux 环境安装于 /opt/h07-artifacts/venv，只读提供给任务。PPTX 成果增加 ZIP/XML 格式及路径校验。

渲染复用 LibreOfficeKit 稳定 C 接口及 Poppler；桌面 LibreOffice 启动器依赖沙箱禁止的本地套接字，不能通过开放网络或共享 /tmp 绕过。convert.py 在有超时的子进程内调用既有 LibreOffice 导出 PDF，预览与配置均留在任务 work 目录。相同原生沙箱下已成功生成 Word、PDF 和 PNG。

对照固定 rust-v0.163.0 上游 codex-api/src/sse/responses.rs、protocol/src/error.rs、core/src/session/turn.rs：max_output_tokens 导致 ResponseIncomplete，属于终止错误，不自动重试、不拼接不完整工具参数。适配代理补记 incomplete/failed 的 usage，保留 output_limit 原因；界面增加明确提示。短命令和分段脚本仅为预防，不能称为无限长生成或自动恢复。

定向回归 12 项通过（proxy-check.xml），覆盖 completed/incomplete/failed 用量及预算边界、PPTX 拒绝异常包、适配目录、渲染边界和只读运行库。TypeScript、构建和包体门禁通过：首屏 JS 156.74/160 KiB，总 JS 399.44/400 KiB，CSS 预算未变。工作台 71 文件哈希检查通过。

真实 Word 运行 1153268d-1c51-4a7f-bc7a-5b4a09e5b34e 已生成采购明细核对.docx 并渲染一页，但后续检查耗尽每轮 8 次请求，停止原因为 model_budget，尚未成功发布成果到页面。此前 2376f7a7-93d1-4df1-bb41-aeed8fab5908 为单次输出截断，两类原因不能混淆。PPT 实际模型流程和 Word/PPT 页面完整交付仍待完成，不能算已验收。预算未放宽；完整门禁未跑，未提交、推送或发布。


## 2026-10-23 文档生成流程优化与页面交付复测

本节更新上节尚未完成的端到端状态。修复代理在技能启用时误过滤 Codex 原生 `<skills_instructions>` 的问题，保留原生技能发现入口；普通私有开发指令仍按原有边界过滤。Documents/Presentations 默认复用 python-docx/python-pptx 的小型 create.py，模型主要生成内容 JSON，避免每轮重新编写排版脚本及反复探测环境。技能包为 SKILL.md、create.py、render.py、convert.py、图标五项。渲染直接返回页数及提取文本，减少额外读取。

代理传递当前剩余调用次数，最后一次保留工具定义但 tool_choice=none 用于如实报告；每轮 8 请求、每次 4096 输出 token 及其他资源上限不变，不拼接截断参数、不伪造完成。LibreOfficeKit 成功导出并显式释放后采用 pylokit 上游记录的进程退出方式，处理重复复现的析构退出崩溃；失败仍为非零退出。Word/PPT 重复转换自检通过。参考 https://github.com/xrmx/pylokit 。

真实模型经页面生成、修订、发布成果及点击下载均完成：
- Word 初次运行 dfde1a16-c303-4484-8b4f-9320ef8cbc09：6 请求、30 秒；修订运行 1bc860bf-9d4a-4c0b-a1a2-d07f5c442099：5 请求、31 秒，采购核算报告-修订版.docx，一页、可编辑表格。
- PPT 初次运行 46953cab-7500-4329-a83f-9fe44eb0006a：5 请求、31 秒；修订运行 4dababb9-bfa2-475c-a743-7ce127b97254：3 请求、27 秒，采购核算演示简报.pptx v2，三页、原生表格。

生成内容曾擅自使用未税口径，已通过真实会话修订为核算金额、税费口径待确认。逐页查看 Word 一页及 PPT 三页 PNG，未见溢出或截字，合计 202.00 元；两份实际鉴权下载与运行成果 SHA256 一致。桌面和 390×844 浏览器视口检查成果下载、命令展开收起与长路径换行，未发现新的布局问题，已恢复桌面并保留演示服务。证据集中在 .scratch/h07：word-final.json、ppt-final.json、delivery-verification.json、ppt-mobile-final.png、ppt-mobile-command.png、ppt-desktop-final.png 及 deliverables/。

定向测试包括技能代理 6 项（skill-catalog-proxy.xml）、成果与目录验证（authoring-check.xml、native-skill-proxy.xml）、技能更新保留冻结运行（budget-aware.xml），均通过。前端本轮未变，沿用已通过的 artifact-bundle.json：总 JS 399.44/400 KiB，预算未改。工作台保护清单 71 文件再次核对一致。

完整门禁依用户要求留待收工前；手机为浏览器尺寸测试，未检查真机键盘或 Microsoft Office 原生应用。当前验证默认文档/幻灯片工作流，不代表任意复杂版式均无需审阅。未提交、推送或发布。


## 2026-10-23 采购示例排版优化

参考本机官方 Documents 的标题、表格、渲染审阅规范，以及 Presentations/style_guidelines.md 的内容驱动布局、原生图表和扁平构图。继续使用既有 python-docx/python-pptx、LibreOfficeKit 和 Poppler，未引入新依赖或改变前端布局。

Documents 增加副标题、开篇摘要、页脚、列宽权重与数字列对齐，清除模板段落边框；表头重复及禁止拆分行由原生 OOXML 设置。Presentations 复用库的原生图表，新增 metric/chart/steps 三种内容结构，保留既有正文与表格结构；统一深青色、字号层级及留白，禁用图表自动标题和主题阴影。字段兼容旧内容 JSON，不覆盖旧输出，图表拒绝不匹配、非有限及负值数据。

定向目录测试 design-catalog.xml 通过；scripts/check-artifact-authoring.py 在已安装的隔离运行库通过，验证可编辑嵌入图表、Word 表头/对齐/无边框和输出路径/覆盖保护。真实模型初稿 e34a848a-c02e-42a5-96bc-defc29abb2b2 同时生成 Word/PPT，5 请求、35 秒；视觉审阅后修订 d5ac9fbd-f768-40ce-96af-39d96b52e8cc 完成，7 请求，Word 精排版一页、PPT四页。后续一次服务重启后的原会话续接 a41b5dfb-a525-4d11-98c2-f3d3cf70177e 在 context 阶段 -32603（0 模型请求），保留 design-shadow-run.json，属于运行时恢复问题，不能归为生成成功；另开独立生成任务验证最终 PPT。

本轮仅修改技能脚本与说明、自检和本记录；工作台保护清单 71 文件未变，调用与包体预算未放宽。完整门禁仍留待收工前，未提交、推送或发布。


最终交付：Word 使用 d5ac9fbd-f768-40ce-96af-39d96b52e8cc 的采购核算报告-精排版.docx；PPT 使用 ff4c4295-5bcb-4991-875f-ab5376b576c9 的采购核算简报-设计版.pptx v2（3 请求、27 秒）。已逐页查看一页 Word 与四页 PPT，主题阴影、重复标题已清除，数值一致、文字未溢出；原生图表内包含可编辑数据工作簿。再次纠正了模型自行推定未税口径的内容，并在 Presentations 技能中补充金额标签及未知税费口径约束；这是模型语义质量风险，不能仅靠文件结构校验声称消除。

两份鉴权下载与成果 SHA256 一致，证据 design-delivery.json、design-ppt-final.json、design-final-run.json。为本次查看而生成的独立静态预览在 .scratch/h07/package-dist/procurement-design/，页面 http://127.0.0.1:4179/procurement-design/index.html；仅含合成演示成果，不是新增产品功能或正式发布，未增加产品包体。已在浏览器打开并演示 PPT/Word 切换与下载，原生成聊天保留。工作台 71 文件再次一致。运行时恢复失败单独保留待查，不影响已下载成品；未做 Office 原生应用兼容验证及完整门禁。


### 2026-10-23 采购示例第二轮精修

复用现有 Documents/Presentations 生成入口，仅调整两份生成脚本的排版：Word 统一字号与段距、表格和正文对齐；PPT 使用浅底重点数字页、简化原生图表、浅色表头和横向步骤行。采购合成示例仍为 17 件、202.00 元，税费口径待确认。

真实模型运行 `d31da1f2-7c16-422a-a478-1b2a06239654` 已完成，共 6 次模型请求；Word 1 页、PPT 4 页。逐页检查渲染图未见溢出或遮挡；两个成果的下载内容与登记 SHA256、留存文件一致。可编辑图表与边界检查沿用本轮 refine-v1 自检，全部通过。证据位于 `.scratch/h07/refine-delivery.json` 和同目录 deliverables。

工作台保护清单 71 项本轮核对未变；未修改前端代码、依赖或预算，未提交、推送、发布。完整门禁仍留到收工前，未在 Microsoft Office 中复核；先前服务重启后的上下文恢复问题仍单独待查，本次新对话成功不代表其已修复。


### 2026-10-23 PPT 背景与版式补充

按用户对纯白背景的反馈，在既有 python-pptx 入口增加深青双色重点页、暖灰内容页、金色点缀、双色原生图表、深色表头和编号步骤带。复用同一份已生成内容 JSON 确定性重渲染，未追加模型调用，未改变预算或前端依赖。background-v1 自检与 4 页渲染通过，逐页人工视觉检查无溢出遮挡。可编辑 PPT 和证据保存在 `.scratch/h07/background-v1/`，预览页已更新；本轮未重新通过聊天提交生成，不把脚本验证表述为新增真实模型验证。Word 保持上一版。未提交、发布，完整门禁和 Microsoft Office 复核仍未执行。
