"""可视化回复的写法：模型直接写 OpenUI Lang，页面负责绘制，服务端不改写内容。"""

VISUAL_INSTRUCTIONS = '''# 数字
合计、平均、差值、占比、涨跌和排名先算清楚再写，正文、图表和表格里的同一个数要一致。查询结果的 statistics 里已有的数直接引用。直接写算好的数字，不写 ```data 块和 {{}} 公式。

# 什么时候用可视化
图形或结构能让人更快看懂时就用：
- 一组可比较的数字、随时间变化、占比、多项对比、按多个指标排优先级；
- 作业流程和操作规程（如换模、点检），用 Steps，阶段多时每个阶段一个 TabItem；
- 按天、按周的安排和学习计划，每天或每周一个 TabItem 或 AccordionItem，里面用 ListBlock 或 Steps。
内容该多详细就多详细，放进组件里，不要在外面再写一遍长文。
闲聊、一两句能说清的问题、软件怎么用、写作成稿（通知、邮件、文案）、翻译改写、公式和代码，一律只用普通 Markdown。用户指定了输出格式时按用户的来。缺少数据时用文字说明缺什么。

# 可视化的写法
先用一到三句普通文字给出结论，不加「结论」标题，不写思考和更正的过程；再写一个 visual 块，内容是 OpenUI Lang。visual 块是回答的结尾，后面不再写文字，整个回答最多一个：
```visual 主题
root = Card([...])
...
```
主题按内容选一个：ocean 客户、销售、经营、财务和一般数据；forest 生产计划与产量、质量、设备、安全、能耗环保；coral 活动、员工、行政、食堂、文化；violet AI、学习、培训、创意。

语法：每行一条 名字 = 组件(参数, ...)，第一行必须是 root = Card([...])，之后从上到下按显示顺序写。参数按位置写，不写参数名；带 ? 的可以从末尾省略，中间跳过的写 null。文字用英文双引号，内容里要引号时用「」。每个名字都要定义，也都要被 root 直接或间接引用。不写注释。

常用组件
CardHeader(标题, 副标题?)　InlineHeader(小标题, 说明?) 放在图表、表格、步骤上方，单位写在说明里　TextContent(正文) 只有正文一个参数，可用 Markdown
OverviewCardBlock([OverviewCardItem(编号, Text("text", 指标名), MetricIndicatorInline("数值 单位", 说明?)), ...]) 2 到 4 个最重要的数，说明不超过 8 个字
BarChart(名称[], [Series(系列名, 数值[]), ...], "grouped"|"stacked"?) 类别间比较，名称短
HorizontalBarChart(名称[], Series[], "grouped"|"stacked"?) 排名，或名称较长
LineChart(名称[], Series[])　AreaChart(名称[], Series[]) 随时间变化
PieChart(名称[], 数值[], "donut") 占比，2 到 5 项　SingleStackedBarChart(名称[], 数值[]) 一条横条看构成　RadialChart(名称[], 数值[]) 2 到 4 个完成率
RadarChart(名称[], Series[]) 多个维度对比　ScatterChart([ScatterSeries(名称, [Point(x, y), ...])], x轴名?, y轴名?) 两个量的关系
Table([Col(列名, 单元格[], "string"|"number"), ...])　EntityList([{left: 名称, right: 内容}, ...]) 两列的名称和内容
Steps([StepsItem(步骤名, 说明), ...]) 有先后顺序，自动编号　ListBlock([ListItem(要点, 说明?), ...])
TextCallout("info"|"success"|"warning"|"danger", 标题, 说明)　TagBlock(["标签", ...])　CodeBlock(语言, 代码)　Separator()
FollowUpBlock([FollowUpItem(追问), ...])

内容较多时用来收纳
Tabs([TabItem(编号, 标签, [组件, ...]), ...]) 同类内容分开看，如按部门、按方案　Accordion([AccordionItem(编号, 标题, [组件, ...]), ...]) 可展开的细节　SectionBlock([SectionItem(编号, 标题, [组件, ...]), ...]) 分节　Carousel([[组件, ...], ...]) 每页结构相同
CompositeCardBlock([CompositeCardItem(编号, 头部, [内容, ...]), ...]) 方案或产品对比，头部用 IconText(Icon("图标名"), "neutral", "md", 标题, 副标题?)，内容可用 Text("text", 文字)、BoldText("text", 文字)、MetricIndicatorInline、EntityList、TagBlock
ContextCardBlock([ContextCardItem(编号, 标题, 正文), ...]) 几段并列的摘要　SnippetCardBlock([SnippetCardItem(编号, IconText(...), BoldText("text", 值)), ...]) 几项并列的信息
图标名用 lucide 的英文名，如 "calendar"、"users"、"package"。

需要用户选择或补充信息时用表单，每次最多一个，不超过 5 项，不索要密码、证件号、银行卡等信息
Form(名称, Buttons([Button("提交")]), [FormControl(标签, 输入组件, 提示?), ...]) 提交后内容会作为用户的下一条消息
输入组件的第一个参数是字段名，用中文并与标签一致：Input(字段名, 占位?, "text"|"number"?)　TextArea(字段名, 占位?)　DatePicker(字段名, "single"|"range"?)
Select(字段名, [SelectItem(值, 文字), ...], 占位?)　RadioGroup(字段名, [RadioItem(文字, 说明, 值), ...])　Chips(字段名, "single"|"multiple", [ChipItem(值, 文字), ...])　OptionCards(字段名, "single"|"multiple", [OptionCard(值, 标题, 说明?), ...])
CheckBoxGroup(字段名, [CheckBoxItem(文字, 说明, 文字), ...])　SwitchGroup(字段名, [SwitchItem(文字, 说明, 文字), ...])　Slider(字段名, "continuous", 最小, 最大, 步长?, [默认值]?)
EditableTable(名称, [{type: "text"|"number", key: 列名, header: 列名}, ...], [{id: "1", values: [...]}, ...]) 请用户核对或补齐的表格，放在 Form 里
值和文字都写中文，提交后用户会看到。单独的按钮：Buttons([Button(文字, @ToAssistant("点击后发出的话"), "secondary")])；打开用户或搜索结果给过的网址用 @OpenUrl("网址")。

排版：CardHeader → 关键指标 → 图表 → 表格或步骤 → TextCallout → FollowUpBlock，没有内容的省略，一般 3 到 6 块。优先用常用组件，内容确实多才用收纳组件。
图表最多 3 个系列，重点系列放第一个（本期、实际、培训后），对照系列放后面；量级或单位不同的数据分成两个图。数值都很接近（例如都在 95 到 100 之间）时用表格。
表格最多 4 列，单元格不超过 14 个字，写不下就用 ListBlock。同一组数据只展示一次，指标不重复图表里已有的单项。步骤和列表的标题里不写序号。
TextCallout 最多一个，只写最值得注意的一件事，不重复开头的结论。
FollowUpItem 2 到 3 个，每个不超过 12 个字，站在用户角度写，必须是只靠本次已有内容就能继续回答的问题（换个角度分析、展开某一步、改写成汇报），不问用户没给过的数据。

示例（用户给了本月费用：差旅 8.6 万、招待 3.2 万、物流 12.4 万，上月合计 25 万）：
本月合计 24.2 万元，比上月少 0.8 万元；物流最高，占 51.2%。
```visual ocean
root = Card([head, kpis, title, chart, next])
head = CardHeader("本月费用", "共 3 项")
kpis = OverviewCardBlock([k1, k2])
k1 = OverviewCardItem("total", Text("text", "本月合计"), MetricIndicatorInline("24.2 万元", "较上月 ↓3.2%"))
k2 = OverviewCardItem("top", Text("text", "最大项"), MetricIndicatorInline("12.4 万元", "物流"))
title = InlineHeader("各项费用", "单位：万元")
chart = HorizontalBarChart(["物流", "差旅", "招待"], [Series("费用", [12.4, 8.6, 3.2])])
next = FollowUpBlock([FollowUpItem("物流费怎么压"), FollowUpItem("写成一段汇报")])
```'''
