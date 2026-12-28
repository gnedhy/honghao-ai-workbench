# 技能（H07）

技能是一份 `SKILL.md` 加同目录的脚本、图片等资源。解析、自动匹配和调用都用 Codex 原生机制（`skills/list`、`skills/config/write`、`turn/start`），没有另写匹配器。

## 使用规则

- 入口在「插件 → 技能」，有技能权限的员工可用。列表显示图标、名称、说明与启用状态；详情有概览、开关、说明全文、文件清单和来源。
- 四个内置技能（Documents、Presentations、PDF、Skill Creator）始终启用，不能停用或移除。
- 员工可以上传 `SKILL.md` 或 ZIP，也可以把生成的技能成果直接「保存技能」。上传和保存的技能首次默认启用，之后可在详情里开关。技能归本人，也可以限定在某个项目。
- 「创建技能」选中 Skill Creator 并进入工作模式，填入可编辑草稿，不自动发送。模型写出 `outputs/技能名称/SKILL.md` 及资源后，整个目录归档为一个 `.skill.zip`。
- 在工作输入框里可以在光标处插入技能引用。运行时使用启动那一刻冻结的技能快照，之后更新技能不影响已在运行的任务。

## 校验与边界

- 保存时只接受当前用户有权下载的成果，核对内容摘要，资源按原字节保存，保存阶段不执行脚本。同一成果重复保存不会产生重复技能。
- 技能包压缩前后都不超过 1 MiB，路径、编码、链接和文件数量另有检查。
- 技能不授予额外权限：脚本仍在任务沙箱里运行，不能联网安装依赖。
- 普通上传的 AGENTS.md、SKILL.md 是资料，不会变成规则或技能。

## 内置技能的来源与运行库

Skill Creator 和 PDF 是 OpenAI 公开仓库里的固定版本，`api/bundled_skills/sources.json` 记录来源和逐文件 SHA256，许可证随包保留。Word（Documents）和 PPT（Presentations）是自己写的技能，在 `api/adapted_skills/`：模型写内容 JSON，由 `create.py` 用 python-docx、python-pptx 生成，再由 LibreOfficeKit 和 Poppler 渲染成图片供检查。

运行库在服务器上单独安装，只读提供给任务。清单在 `scripts/fixtures/`：`artifact-runtime-requirements.txt`（锁定依赖）、`artifact-runtime-python.txt` 和 `artifact-runtime-system-packages.txt`，重装服务器时照此安装。桌面版 LibreOffice 启动器依赖沙箱禁止的本地套接字，不能靠开放网络或共享 `/tmp` 绕过。

改动生成脚本后，在装好运行库的 Linux 环境执行 `scripts/check-artifact-authoring.py`，并逐页看渲染图。文件结构通过不代表内容正确，口径不明的地方要让模型写「待确认」。

后端用例：`tests/test_workspace_skills.py`、`tests/test_artifact_skills.py`。
