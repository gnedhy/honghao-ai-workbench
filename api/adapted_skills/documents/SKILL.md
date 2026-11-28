---
name: documents
description: 创建、编辑 Word DOCX 文档；使用 python-docx 生成可编辑文档并渲染检查排版。
---

# Documents 适配版

这是企业 Harness 的开源实现，参考 Codex 的生成、渲染、检查流程，不使用 OpenAI 专有运行库。

## 默认生成路径

普通报告或简报直接使用本技能已验证的 `create.py`，模型负责写内容 JSON，排版复用 python-docx。先以结论开篇，再安排明细和待确认事项；标题使用具体名词，标题和小标题为黑色，留白形成层级。结构示例：

```json
{"title":"报告标题","subtitle":"合成演示数据","summary":"核算范围与主要结论","footer":"仅作演示","sections":[{"heading":"结论","paragraphs":["基于已提供资料的结论"]},{"heading":"明细","widths":[3,2],"numeric_columns":[1],"table":[["项目","金额"],["示例","100.00"]]}]}
```

widths 是列宽权重，numeric_columns 是从0起的数字列索引；数字列右对齐，表头跨页重复、行不拆页。未知税费口径明确写待确认，不能默认含税或未税。

将内容写入 `work/content.json`。基础运行环境中直接用 `python3 work/word_report.py work/content.json outputs/成果.docx` 生成普通报告。该路径只用标准库。安装了以下解释器、python-docx 和渲染工具时，可使用完整版式并渲染检查：
```sh
/opt/h07-artifacts/venv/bin/python <技能目录>/create.py work/content.json outputs/成果.docx && /opt/h07-artifacts/venv/bin/python <技能目录>/render.py outputs/成果.docx work/preview
```
如完整版生成依赖缺失，本轮改用基础生成命令。渲染器缺失时仍核对成品正文与表格，按实际检查结果交付。正文仅依据用户资料，示例标注合成数据，不编造单据核验、审批或日期。

当前没有图像查看工具时，如实说明只完成内容和结构校验、未做视觉检查；不要用像素统计替代。PDF 页数和内容已返回时无需再次提取。

## 范围

“简洁商务风”或普通明细表属于默认版式，直接复用 create.py。只有用户明确要求默认结构不能表达的图表、图片或特殊布局时，才使用已安装的 Python 库做定制；长脚本分段写入，各次参数保持完整。修改旧文件时保留原文件，只将新成果写入 outputs/。生成失败应报告真实原因，不能声称检查通过。
