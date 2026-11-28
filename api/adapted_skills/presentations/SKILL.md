---
name: presentations
description: 创建、编辑 PowerPoint PPTX 演示文稿；使用 python-pptx 生成原生可编辑页面并渲染检查排版。
---

# Presentations 适配版

这是企业 Harness 的开源实现，参考 Codex 的生成、渲染、检查流程，不使用 OpenAI 专有 Artifact Tool。

## 默认生成路径

普通报告或简报直接使用本技能已验证的 `create.py`，模型负责写内容 JSON，排版复用 python-pptx。先选每页的表达方式：核心数字用 metric，数量比较用 chart，顺序行动用 steps，明细用 table。避免整份简报只用正文段落。采用统一深青色、留白与字号层级，图表和表格保持原生可编辑。结构示例：

```json
{"footer":"合成演示数据","slides":[
{"layout":"metric","title":"核算结论","label":"核算合计","value":"202.00","unit":"元","paragraphs":["2种物料，共17件","税费口径待确认"]},
{"layout":"chart","title":"金额构成","chart":{"label":"核算金额（元）","categories":["物料A","物料B"],"values":[102,100]},"paragraphs":["按数量乘单价核算"]},
{"title":"核算明细","table":[["物料","数量","单价","金额"],["A","12","8.50","102.00"]]},
{"layout":"steps","title":"后续确认","steps":[{"title":"复核数据","body":"确认数量与单价"},{"title":"确认口径","body":"补充税费口径"}]}]}
```
图表使用1至8个非负数值；每页步骤1至3项。metric 右侧最多3条短说明，steps 正文每项不超过60字。篇幅超出时分页，不缩小字号堆字。示例数字只用于展示格式，实际值必须来自用户资料。

将内容写入 `work/content.json`，然后在同一次命令调用中依次执行：
```sh
/opt/h07-artifacts/venv/bin/python <技能目录>/create.py work/content.json outputs/成果.pptx && /opt/h07-artifacts/venv/bin/python <技能目录>/render.py outputs/成果.pptx work/preview
```
两条命令依次完成生成、重新打开校验、PDF 与 PNG 渲染，并返回页数和提取文字。核对结果后立即交付；只有实际错误或用户明确要求特殊版式时才读辅助脚本、探测环境或编写定制代码。技能运行库、中文字体与命令均已配置。税费口径未知时，金额标签统一使用“核算金额／核算合计”，明确标注“税费口径待确认”；不得自行推定含税或未税。正文仅依据用户资料，示例标注合成数据，不编造单据核验、审批或日期。

当前没有图像查看工具时，如实说明只完成内容和结构校验、未做视觉检查；不要用像素统计替代。PDF 页数和内容已返回时无需再次提取。

## 范围

数字重点、比较图表、步骤和明细表均直接复用 create.py。只有这些结构不能表达的图片或特殊布局才使用已安装的 Python 库做定制；长脚本分段写入，各次参数保持完整。修改旧文件时保留原文件，只将新成果写入 outputs/。生成失败应报告真实原因，不能声称检查通过。
