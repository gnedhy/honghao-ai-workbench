# 在本项目落地

参考页面是 Tailwind 写的，本项目是 **React 19 + 普通 CSS / CSS Modules + lucide-react**，没有 Tailwind，也不要引入。本文说明怎么把参考页面的写法翻译成本项目的写法。

## 1. 接入（第一批完成，只做一次）

1. `src/styles.css` 第一行加 `@import '../design-system/tokens.css';`，放在现有 `@import` 之前。`tokens.css` 由 `tokens.json` 生成，不手改。
2. 字体本地打包，不走 Google Fonts（内网与国内网络不可靠）：
   `npm i @fontsource/commissioner @fontsource/schibsted-grotesk @fontsource/source-code-pro`，在 `src/main.tsx` 只引入用到的字重：Commissioner 400/500/600、Schibsted Grotesk 600/700、Source Code Pro 500。新增依赖要写进交付汇报。
3. `:root` 的 `font-family` 改为 `var(--font-body)`，`color` 改为 `rgb(var(--c-on-surface))`；`html` 背景改为 `rgb(var(--c-background))`。
4. 旧变量过渡：在 `src/styles.css` 的 `:root` 里把旧变量改成指向新 token 的别名，让未改到的界面先整体跟上，再逐批把消费处改成直接用 `--c-*`。全部消费者迁完后删掉别名。

| 旧变量 | 改为 |
| --- | --- |
| `--canvas` | `rgb(var(--c-background))` |
| `--sidebar`、`--context-sidebar`、`--surface`、`--selection-hover` | `rgb(var(--c-surface-container-low))` |
| `--surface-strong`、`--selected` | `rgb(var(--c-surface-container))` |
| `--selected-border`、`--border` | `rgb(var(--c-outline-variant))` |
| `--text` | `rgb(var(--c-on-surface))` |
| `--muted` | `rgb(var(--c-on-surface-variant))` |
| `--disabled` | `rgb(var(--c-outline))` |
| `--focus-ring` | `rgb(var(--c-on-primary-tint))`（不用琥珀 `primary`，对比度不够） |
| `--green` / `--amber` / `--danger` | `rgb(var(--c-success))` / `rgb(var(--c-warning))` / `rgb(var(--c-error))` |
| `--shadow-soft` | `var(--shadow-overlay)` |
| `--shadow-composer` | `var(--shadow-card)` |
| `--primary`、`--primary-hover`、`--primary-active`、`--enabled-color` | **不做别名**：它们现在是近黑色，被白字按钮和开关使用，直接换成琥珀会让白字不可读。逐个消费处按组件规范改（主按钮琥珀底 + `on-primary` 字；开关等照参考页面 `_5`）。 |
| `--blue` | **不做别名**：规范里没有蓝色。逐个消费处判断：链接/品牌文字用 `on-primary-tint`，信息提示用 `on-surface-variant`。 |
| `--motion-*`、`--ease-*` | **保留不变**（见 DESIGN_SYSTEM.md「动效」） |

## 2. 写法对照

| 参考页面（Tailwind） | 本项目（CSS） |
| --- | --- |
| `bg-surface-container-lowest`、`text-on-surface` | `background: rgb(var(--c-surface-container-lowest)); color: rgb(var(--c-on-surface));` |
| `border-outline-variant/80` | `border: 1px solid rgb(var(--c-outline-variant) / .8);` |
| `text-body-sm` | `font: var(--type-body-sm); letter-spacing: var(--tracking-body-sm);` |
| `font-mono tabular-nums` | `font: var(--type-mono-sm); font-variant-numeric: tabular-nums;` |
| `p-3.5`、`gap-2.5` | `padding: var(--space-3_5); gap: var(--space-2_5);` |
| `rounded`、`rounded-md`、`rounded-lg`、`rounded-full` | `border-radius: var(--radius-default)` / `var(--radius-md)` / `var(--radius-lg)` / `var(--radius-full)` |
| `shadow-card` | `box-shadow: var(--shadow-card);` |
| `h-8`、`h-7`、`h-10` | `height: var(--control-md)` / `var(--control-sm)` / `var(--control-lg)` |
| `text-[18px]`（Material Symbols） | lucide `size={18} strokeWidth={1.75}` |
| `backdrop-blur-md` | `backdrop-filter: blur(12px);`（毛玻璃模糊半径不是 token，照参考页面取 12/24/40px） |
| `duration-state-change ease-state-change` | `transition: … var(--motion-fast) var(--ease-out);` |
| `active:scale-[0.98]` | `:active:not(:disabled) { transform: scale(.98); }` |
| `focus-visible:ring-2 ring-primary` | 沿用现有 `:focus-visible` 规则（含 `data-input-modality` 判断），颜色用 `--focus-ring`（即 `on-primary-tint`），不用琥珀 |

卡片配方：`background: rgb(var(--c-surface-container-lowest) / .95); border: 1px solid rgb(var(--c-outline-variant) / .8); border-radius: var(--radius-md); box-shadow: var(--shadow-card);`，hover 只把边框换成 `rgb(var(--c-outline) / .7)`。

## 3. 字号与「设置 → 字号」

本项目有 5 档字号设置（`html[data-font-size]` → `--ui-font-offset`，默认 1px）。`--type-*` 已经接入：默认档时字号等于规范值，其他档整体加减。**不要**再写 `calc(13px + var(--ui-font-offset))` 这类旧写法，统一用 `font: var(--type-*)`。

## 4. 图表（recharts）

recharts 的 `stroke` / `fill` / `tick` 属性里写不了 `var()`。新建一个共用的图表主题模块（例如 `src/chartTheme.ts`），用 `getComputedStyle(document.documentElement)` 读出 `--c-*` 并拼成 `rgb(r g b)` 字符串，所有图表从这里取色：网格 `outline-variant`，坐标轴文字 `on-surface-variant`、11px（`caption`，规范最小字号；原看板 10px 一并改为 11px），主序列用 `primary` 并加浅面积填充，对比序列用 `on-surface`。分类色板规范里还没有，现有分类配色先保留并加 `ds-allow` 注释，在汇报里列为设计缺口。

## 5. 布局

- 左侧栏保留 292px、右侧上下文栏保留 320px（要放项目、会话和任务详情，比参考页面内容多）；窄屏规则不动。只改它们的表面、间距、导航项样式。
- 顶栏、内容区内边距照参考页面（顶栏水平 `space-6`）。
- 触屏设备（`@media (pointer: coarse)`，与屏幕宽度无关）上工具行、菜单项和触控入口的点击区域至少 44px；看得见的控件仍按 28/32/40px，用透明内边距或伪元素扩展点击区，不把控件本身放大。
- 手机（≤767px）上的下拉菜单、抽屉改为底部面板（`src/components/sheet.ts` 的 `useSheetMode`），面板菜单项每项至少 48px，左图标、右勾选。
- 菜单与下拉面板外框统一 `--radius-md`（12px），原上传加号菜单的 14px 一并改掉；菜单项 8px 不变。

## 6. 深色主题

`tokens.css` 已含深色值（`<html class="dark">`）。本项目目前没有主题切换，**在全部界面迁移完成之前不要开放深色**：没改完的地方还有写死的浅色，打开就会花屏。每批仍要保证不新增写死颜色，这样最后只需加切换入口。加切换入口（设置页选项与保存）属于新功能，到时单独确认。

## 7. 允许的例外

在该行加 `ds-allow: 原因` 注释，自查脚本会跳过：

- 品牌标志、文件图标 SVG 内部的品牌色，「问 AI」虹彩球三色（用 `design-system/assets/` 的 SVG）。
- 登录页（参考 `_6`）的黑金背景区：两种主题下都是深色，白字、白边与大投影照参考页面。
- 空状态插画图标（48px）。
- 图表分类色（见第 4 节）。
- 项目颜色：`ProjectColor` 的六种值（含蓝、紫、玫红）是用户为项目保存的数据，保留原值与含义；把色值集中到一处（如 `ProjectMark` 的样式）并标注 `ds-allow`。
- 布局尺寸（宽度、`grid-template-columns`、大于 32px 的间距）不受间距档位限制。

## 8. 自查与验收口径

`src/styles.css`、`WorkbenchSurface.module.css` 等共用大文件同时承载后续批次的界面，不要求每批整份清零：

- 每批对本批迁移到的规则和文件做到零命中；
- 共用大文件每批照常跑完整检查并记下剩余基线，命中数只能减少、不能增加；
- 最后一批执行全量清零（例外须有 `ds-allow` 原因），并附旧变量 `rg` 结果和 `previews/` 的核对，因为检查器不扫预览、普通 `.ts` 和 SVG。



```bash
node design-system/check-ui.mjs <改动的 css/tsx 文件或目录>   # 应为 0 处
node design-system/check-ui.mjs --summary                       # 全量现状，按文件排序
```

检查项：写死颜色、任意字号、圆角/阴影未用 token、34/36/38/42px 控件高、非 4px 步进间距、lucide 尺寸不在四档、`tertiary`。脚本按行判断，压缩成一行的 CSS 会把多处算作一处。需要人工确认：`--radius-lg` 只用在浮层上；琥珀 `primary` 的使用范围见 DESIGN_SYSTEM.md「颜色」。

之后照常跑项目自己的门禁：`npm run build`、`npm run check:frontend`、`npm run test:frontend`，以及受影响界面的隔离预览与实际消费者检查（见 `docs/components.md`）。

## 9. 产品名与标志

2026-12-08 起本系统更名为「AI小组」，标志改为 `design-system/assets/ai-xiaozu-mark.svg`。这是本次升级中唯一允许改动的文案。

**要改**（产品名、产品标志出现的地方）：

- 界面：`index.html` 的 `<title>` 与 favicon、`Sidebar.tsx` 字标、`LoginScreen.tsx`（写作「登录 AI小组」，照参考页 `6.html`）、`SettingsDialog.tsx` 关于页、`previews/` 里的同类字标。
- 标志：`BrandMark` 与 favicon 改用新标志（尺寸与安全区见 `assets/README.md` 和参考页 `logo.html`）；`public/brand-gold-20261022.svg` 在没有引用后删除。
- 运维与导出里显示给人看的产品名：`api/cli.py` 启动横幅、`scripts/operations-monitor.py` 页面标题、`api/procurement_excel.py` 批注作者「宏昊工作台」。
- 文档标题与产品描述：`README.md`、`PRODUCT.md`、`CONTEXT.md` 开头的产品名。

**不改**（这些是公司、部门、仓库或历史记录，不是产品名）：

- 部门与仓库等业务数据：「宏昊生物」「宏昊原料仓」「宏昊成品仓」等。
- 测试夹具和示例数据里的项目名（如 `宏昊 AI 中台`），除非对应断言检查的就是产品名；`tests/test_health.py` 的页面文字断言随 `index.html` 一起改。
- `docs/history/`、`docs/adr/`、`docs/releases/` 等历史记录。

改名单独一批提交（建议放在第 1 批之后），汇报里列出每处改动和保留项。
