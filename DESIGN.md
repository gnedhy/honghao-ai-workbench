# 界面设计约定

视觉以 [design-system/](design-system/README.md) 为准：琥珀主色、冷岩灰表面、Schibsted Grotesk / Commissioner / Source Code Pro（中文沿用系统字体），以及颜色、字号、间距、圆角、阴影、控件高度和图标尺寸 token。组件入口、交互、动效时长与无障碍以[组件索引](docs/components.md)为准，两边冲突时先确认再改。具体页面的约定在 `.impeccable/surfaces/`。

- 深色主题在常规设置「外观」开放，默认浅色，改界面时两种颜色都要看。
- 产品名为「AI小组」，标志是积木图标（`design-system/assets/ai-xiaozu-mark.svg`）；公司、部门与仓库等业务名称不变。
- 焦点环、菜单圆角、手机触控区、开关、项目颜色与任务状态的确认结果记录在 `design-system/DESIGN_SYSTEM.md`「已定决策」。

## 分段选择

- 全局 `sliding-segments` 与 `segmented-control` 使用浅灰轨道、白色选中底和轻阴影，选中底 200ms 滑移，支持减少动态效果。
- CSS 模块中的选中按钮保持透明，由共用指示底统一绘制；不改变按钮文案、行为与权限。

菜单、日期范围、表格和分页复用[组件索引](docs/components.md)登记的现有组件，不另写同类控件。

机器可读约定在 `.impeccable/design.json`，全局组件变更时一起更新。
