# 在本项目落地

本项目是 **React + 普通 CSS / CSS Modules + lucide-react**，不引入 Tailwind 和 Material Symbols。本文说明 token 怎么用、哪些地方可以例外。

## 1. 接入

- `src/styles.css` 第一行引入 `tokens.css`，它由 `tokens.json` 生成，不手改。
- 字体用 `@fontsource/*` 打包到本地，`src/main.tsx` 只引入用到的字重：Commissioner 400/500/600、Schibsted Grotesk 600/700、Source Code Pro 500。

## 2. 写法

| 要写什么 | 怎么写 |
| --- | --- |
| 颜色 | `rgb(var(--c-on-surface))`；带透明度写 `rgb(var(--c-outline-variant) / .8)` |
| 文字 | `font: var(--type-body-sm); letter-spacing: var(--tracking-body-sm);` |
| 数字、日期、ID | `font: var(--type-mono-sm); font-variant-numeric: tabular-nums;` |
| 间距 | `var(--space-3)`，半格写下划线：`var(--space-2_5)` |
| 圆角 | `var(--radius-default)`、`var(--radius-md)`、`var(--radius-lg)`、`var(--radius-full)` |
| 阴影 | `var(--shadow-card)`、`var(--shadow-overlay)` |
| 控件高度 | `var(--control-sm)`、`var(--control-md)`、`var(--control-lg)` |
| 图标 | lucide `size={18} strokeWidth={1.75}` |
| 动效 | `var(--motion-*)` 与 `var(--ease-*)`，见 DESIGN_SYSTEM.md「动效」 |
| 键盘焦点 | 沿用现有 `:focus-visible` 规则（含 `data-input-modality` 判断），颜色用 `--focus-ring`，不用琥珀 |

卡片配方：`background: rgb(var(--c-surface-container-lowest) / .95); border: 1px solid rgb(var(--c-outline-variant) / .8); border-radius: var(--radius-md); box-shadow: var(--shadow-card);`，hover 只把边框换成 `rgb(var(--c-outline) / .7)`。

## 3. 字号与「设置 → 字号」

5 档字号设置（`html[data-font-size]` → `--ui-font-offset`，默认 1px）已经接入 `--type-*`：默认档等于规范值，其他档整体加减。统一写 `font: var(--type-*)`，不要自己拿 `--ui-font-offset` 计算。

## 4. 图表

颜色用 `chart-*`，网格用 `outline-variant`，坐标轴文字用 `on-surface-variant`、`caption`。主序列用 `primary` 加浅面积填充，对比序列用 `on-surface`。

## 5. 布局

- 左侧栏 292px，右侧上下文栏 320px，顶栏水平内边距 `space-6`。
- 触屏设备（`@media (pointer: coarse)`，与屏幕宽度无关）上工具行、菜单项和触控入口的点击区域至少 44px；看得见的控件仍按 28/32/40px，用透明内边距或伪元素扩展点击区。
- 手机（≤767px）上的下拉菜单、抽屉改为底部面板（`src/components/sheet.ts` 的 `useSheetMode`），面板菜单项每项至少 48px，左图标、右勾选。

## 6. 深色主题

`<html class="dark">`，在常规设置「外观」切换，默认浅色。只要颜色都用 token，两种主题会一起生效；改界面时两种都要看。导出的图片固定用浅色。

## 7. 允许的例外

在该行加 `ds-allow: 原因` 注释，自查脚本会跳过：

- 品牌标志、文件图标 SVG 内部的品牌色，「问 AI」虹彩球三色（用 `assets/` 的 SVG）。
- 登录页的深色背景区：两种主题下都是深色。
- 空状态插画图标（48px）。
- 项目颜色：`ProjectColor` 的六种值是用户保存的数据，保留原值与含义。
- 布局尺寸（宽度、`grid-template-columns`、大于 32px 的间距）不受间距档位限制。

## 8. 自查

```bash
node design-system/check-ui.mjs <改动的 css/tsx 文件或目录>   # 改动的文件应为 0 处
node design-system/check-ui.mjs --summary                       # 全量现状，按文件排序
```

检查写死的颜色、任意字号、圆角和阴影未用 token、不在三档的控件高度、非 4px 步进间距、不在六档（14–24）的图标尺寸。只用 `--ds-*` 的新样式文件还会查：时长和曲线用 `--ds-motion-*`、字重只有 400 和 500、不再用旧变量。脚本按行判断，不扫普通 `.ts` 和 SVG。需要人工确认：`--radius-lg` 只用在浮层上；琥珀 `primary` 的使用范围见 DESIGN_SYSTEM.md「颜色」。

## 9. 产品名与标志

界面、文档标题和导出内容里的产品名统一写「搭子」，标志用 `assets/brand/`。公司、部门、仓库等业务名称（如「宏昊生物」「宏昊原料仓」）是业务数据，不改。
